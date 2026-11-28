import { NextRequest } from "next/server";
import { AnalyzeRequestSchema } from "@/types/agents";
import { ConversationState } from "@/lib/agents/conversationState";
import { buildCachedSystemPrompt } from "@/lib/agents/cachedContext";
import { MonitorAgent, type MonitorResult, type RawDealTerm, type RawWalkAway } from "@/lib/agents/monitorAgent";
import type { DealRole } from "@/lib/context/speakers";
import type { DealTerm, PersonRead, WalkAwayStatus } from "@/types/agents";
import { liveSessions, type LiveSession } from "@/lib/agents/liveSessionStore";
import { hasSubscribers, publish } from "@/lib/agents/liveStream";
import { UsageCapError, withMeeting } from "@/lib/observability/usage";
import type { LiveInsight } from "@/types/insight";
import { readInsightFeedback } from "@/lib/agents/insightFeedback";
import { checkTripwire, parseWalkAwayLimit, type WalkAwayLimit } from "@/lib/agents/walkAwayTripwire";
import type { StrategyBrief } from "@/types/strategy";
import type { ResearchSummary } from "@/types/research";
import type { MeetingSetup } from "@/types/meeting";
import { classifyClaudeError, statusForClaudeFailure } from "@/lib/live/serviceStatus";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Minimum gap between two LLM analyses for one meeting. Transcript is never throttled, only the LLM. */
const MIN_ANALYSIS_INTERVAL_MS = 8000;
/** Sessions idle for longer than this are evicted from memory. */
const SESSION_TTL_MS = 3 * 60 * 60 * 1000;

/** Server-side retries of a failed streamed analysis before it waits for the browser's next request. */
const STREAM_RETRY_LIMIT = 3;

/** How many past insight texts are kept to de-duplicate against. */
const RECENT_INSIGHTS_KEPT = 30;
const sessionStore = liveSessions;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const termKey = (term: string) => term.trim().toLowerCase();

/** True for a research or strategy object with something in it (the brief may still be streaming). */
const hasContent = (value: unknown): boolean =>
  typeof value === "object" && value !== null && Object.keys(value).length > 0;

/** The diarized voice that mic-only capture labels as us. */
const usVoice = (speaker0Is: "me" | "them") => (speaker0Is === "me" ? "0" : "1");

/**
 * Applies the model's sheet on top of the previous one. Terms the model left out are kept
 * (a missed term should never vanish mid-meeting), and updatedAt only moves when a term changes.
 */
function mergeDealSheet(previous: DealTerm[], incoming: RawDealTerm[], now: string): DealTerm[] {
  const byKey = new Map(previous.map(t => [termKey(t.term), t]));
  for (const raw of incoming) {
    if (!raw.term?.trim()) continue;
    const key = termKey(raw.term);
    const prev = byKey.get(key);
    const changed =
      !prev ||
      prev.ourPosition !== raw.ourPosition ||
      prev.theirPosition !== raw.theirPosition ||
      prev.status !== raw.status;
    // Keep who said their position while it stands, even if the model leaves the name out this time.
    const theirSpeaker = raw.theirSpeaker ?? (prev && prev.theirPosition === raw.theirPosition ? prev.theirSpeaker : undefined);
    byKey.set(key, { ...raw, ...(theirSpeaker ? { theirSpeaker } : {}), updatedAt: changed ? now : prev.updatedAt });
  }
  return Array.from(byKey.values());
}

function mergeWalkAway(previous: WalkAwayStatus | null, incoming: RawWalkAway | undefined, now: string): WalkAwayStatus | null {
  if (!incoming) return previous;
  const levelChanged = !previous || previous.level !== incoming.level;
  return { ...incoming, updatedAt: levelChanged ? now : previous.updatedAt };
}

/** Replaces each person's read with the newest one; updatedAt only moves when the stance changes. */
function mergePeople(previous: PersonRead[], incoming: MonitorResult["people"], now: string): PersonRead[] {
  const byName = new Map(previous.map(p => [p.name, p]));
  for (const raw of incoming) {
    const prev = byName.get(raw.name);
    byName.set(raw.name, {
      name: raw.name,
      stance: raw.stance,
      caresAbout: raw.caresAbout || prev?.caresAbout || "",
      updatedAt: prev && prev.stance === raw.stance ? prev.updatedAt : now,
    });
  }
  return Array.from(byName.values());
}

/** People as the screen shows them: only names the user still uses, with the deal role they set. */
function currentPeople(state: LiveSession): PersonRead[] {
  const { speakerNames, speakerRoles } = state.conversationState;
  return state.people.flatMap(person => {
    const voice = Object.keys(speakerNames).find(v => speakerNames[v] === person.name);
    if (voice === undefined) return [];
    const dealRole = speakerRoles[voice] as DealRole | undefined;
    return [{ ...person, ...(dealRole ? { dealRole } : {}) }];
  });
}

const LEVEL_RANK = { unknown: 0, safe: 1, approaching: 2, crossed: 3 } as const;

/**
 * Runs the instant walk-away check on what they just said. Raises the level right away (no AI
 * wait); never lowers it, which is left to the AI's fuller check on the next analysis.
 */
function applyTripwire(
  current: WalkAwayStatus | null,
  limit: WalkAwayLimit,
  theirText: string,
  now: string
): WalkAwayStatus | null {
  const hit = checkTripwire(limit, theirText);
  if (!hit) return current;
  if (current && LEVEL_RANK[current.level] > LEVEL_RANK[hit.level]) return current;
  const changed = !current || current.level !== hit.level;
  return {
    level: hit.level,
    term: current?.term || "Price",
    theirOffer: hit.said,
    ourLimit: limit.label,
    explanation:
      hit.level === "crossed"
        ? `They said ${hit.said}, which is past your ${limit.label} limit.`
        : `They said ${hit.said}, within 10% of your ${limit.label} limit.`,
    updatedAt: changed ? now : current!.updatedAt,
  };
}

function evictIdleSessions(now: number) {
  sessionStore.forEach((s, id) => {
    if (now - s.lastSeenAt > SESSION_TTL_MS) {
      if (s.analysisTimer) clearTimeout(s.analysisTimer);
      sessionStore.delete(id);
    }
  });
}

/** The live state every response carries, analyzed or not. */
function snapshot(state: LiveSession) {
  return {
    commitments: state.conversationState.commitments,
    dealSheet: state.dealSheet,
    walkAway: state.walkAway,
    concessions: state.concessions,
    people: currentPeople(state),
    version: state.version,
    hasStrategy: state.hasStrategy,
  };
}

/** Insights made while no stream was open, handed to the next request instead. */
function takeUndelivered(state: LiveSession): LiveInsight[] {
  const insights = state.undeliveredInsights;
  state.undeliveredInsights = [];
  return insights;
}

/** One LLM analysis of everything pending. Re-queues the batch if it fails. */
async function runAnalysis(meetingId: string, state: LiveSession) {
  const batchSize = state.pendingSegments;
  state.pendingSegments = 0;
  state.analysisInFlight = true;
  state.lastAnalysisAt = Date.now();

  try {
    const result = await withMeeting(meetingId, async () => {
      await state.conversationState.compress();
      return new MonitorAgent().analyze(state.conversationState, meetingId, state.cachedSystemPrompt, {
        walkAwayCondition: state.walkAwayCondition,
        dealSheet: state.dealSheet,
        walkAway: state.walkAway,
        concessions: state.concessions,
        recentInsights: state.recentInsights,
        feedback: state.feedback,
        people: state.people,
      });
    });
    const analyzedAt = new Date().toISOString();
    state.dealSheet = mergeDealSheet(state.dealSheet, result.dealSheet, analyzedAt);
    state.walkAway = mergeWalkAway(state.walkAway, result.walkAway, analyzedAt);
    state.concessions = [...state.concessions, ...result.newConcessions];
    state.people = mergePeople(state.people, result.people, analyzedAt);
    state.recentInsights = [...state.recentInsights, ...result.insights.map(i => i.text)].slice(-RECENT_INSIGHTS_KEPT);
    state.version++;
    return result.insights;
  } catch (error) {
    // Leave the batch pending so the next analysis retries it.
    state.pendingSegments += batchSize;
    throw error;
  } finally {
    state.analysisInFlight = false;
  }
}

/**
 * Streaming mode: the server runs the analysis as soon as the rate limit allows and pushes the
 * result to the open streams, instead of making the browser's request wait for Claude.
 */
function scheduleAnalysis(meetingId: string, state: LiveSession) {
  if (state.analysisTimer || state.pendingSegments === 0) return;
  const wait = state.analysisInFlight
    ? MIN_ANALYSIS_INTERVAL_MS
    : Math.max(0, MIN_ANALYSIS_INTERVAL_MS - (Date.now() - state.lastAnalysisAt));

  state.analysisTimer = setTimeout(async () => {
    state.analysisTimer = null;
    if (sessionStore.get(meetingId) !== state) return; // deleted or restarted meanwhile
    if (state.analysisInFlight) return scheduleAnalysis(meetingId, state);
    try {
      const insights = await runAnalysis(meetingId, state);
      state.failedAnalyses = 0;
      const payload = { analyzed: true, insights, ...snapshot(state) };
      if (publish(meetingId, { type: "analysis", payload }) === 0) state.undeliveredInsights.push(...insights);
      // Speech that arrived while Claude was working gets its own analysis.
      scheduleAnalysis(meetingId, state);
    } catch (error) {
      console.error("[/api/analyze] Streamed analysis failed:", error);
      const capReached = error instanceof UsageCapError;
      // The batch is pending again. Retry it a few times without waiting for more speech; past
      // that (or at the spending cap) the browser's next request schedules it again.
      state.failedAnalyses = capReached ? 0 : state.failedAnalyses + 1;
      if (!capReached && state.failedAnalyses <= STREAM_RETRY_LIMIT) scheduleAnalysis(meetingId, state);
      const message = capReached ? error.message : "Live analysis failed; retrying shortly.";
      const reason = capReached ? undefined : classifyClaudeError(error);
      publish(meetingId, { type: "analysis-error", payload: { message, capReached, ...(reason ? { reason } : {}) } });
    }
  }, wait);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = AnalyzeRequestSchema.safeParse(body);

    if (!parsed.success) {
      return json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
    }

    const { meetingId, segments, isFirstCall, context, speakerNames, speakerRoles, speaker0Is } = parsed.data;
    const now = Date.now();
    evictIdleSessions(now);

    if (isFirstCall || !sessionStore.has(meetingId)) {
      // Mid-meeting the plan alone isn't enough: without the browser's live state (resume) the
      // new session would start with an empty conversation.
      if (!context || (!isFirstCall && !context.resume)) {
        return json({ error: "No live session for this meeting. Resend with the meeting plan.", needsContext: true }, 409);
      }
      // Built once per session so the system prompt stays byte-identical across calls (prompt caching).
      const cachedSystemPrompt = buildCachedSystemPrompt(
        (context.strategy ?? {}) as StrategyBrief,
        (context.research ?? {}) as ResearchSummary,
        context.setup as unknown as MeetingSetup
      );
      const resume = isFirstCall ? undefined : context.resume;
      const walkAwayCondition = typeof context.setup.walkAwayCondition === "string" ? context.setup.walkAwayCondition : "";
      const conversationState = new ConversationState();
      for (const turn of resume?.turns ?? []) conversationState.addTranscriptSegment(turn.speaker, turn.text, turn.voice);
      conversationState.commitments = resume?.commitments ?? [];
      const previous = sessionStore.get(meetingId);
      if (previous?.analysisTimer) clearTimeout(previous.analysisTimer);
      sessionStore.set(meetingId, {
        conversationState,
        cachedSystemPrompt,
        hasStrategy: hasContent(context.strategy),
        lastAnalysisAt: 0,
        lastSeenAt: now,
        analysisInFlight: false,
        pendingSegments: 0,
        walkAwayCondition,
        walkAwayLimit: parseWalkAwayLimit(walkAwayCondition),
        dealSheet: resume?.dealSheet ?? [],
        walkAway: resume?.walkAway ?? null,
        concessions: resume?.concessions ?? [],
        people: (resume?.people ?? []).map(r => ({ name: r.name, stance: r.stance, caresAbout: r.caresAbout, updatedAt: r.updatedAt })),
        recentInsights: resume?.insightTexts ?? [],
        // Survives a server restart: votes are on disk.
        feedback: readInsightFeedback(meetingId).map(f => ({ text: f.text, vote: f.vote })),
        failedAnalyses: 0,
        analysisTimer: null,
        undeliveredInsights: [],
        // Continues from previous so a restarted session never looks older to the browser.
        version: (previous?.version ?? 0) + 1,
      });
    } else if (context && hasContent(context.strategy) && !sessionStore.get(meetingId)!.hasStrategy) {
      // Listening started before the brief was ready. Rebuild the prompt once now that it is
      // (one prompt-cache miss); the conversation and live state stay as they are.
      const session = sessionStore.get(meetingId)!;
      session.cachedSystemPrompt = buildCachedSystemPrompt(
        context.strategy as StrategyBrief,
        (context.research ?? {}) as ResearchSummary,
        context.setup as unknown as MeetingSetup
      );
      session.hasStrategy = true;
    }

    const state = sessionStore.get(meetingId)!;
    state.lastSeenAt = now;
    if (speakerNames) state.conversationState.speakerNames = speakerNames;
    if (speakerRoles) state.conversationState.speakerRoles = speakerRoles;
    if (speaker0Is) {
      // The user changed which voice is them: move the lines already stored to the right side.
      // New segments arrive labeled with the new mapping, so this runs before they're added.
      if (state.speaker0Is && state.speaker0Is !== speaker0Is) {
        state.conversationState.relabelUs(usVoice(state.speaker0Is), usVoice(speaker0Is));
      }
      state.speaker0Is = speaker0Is;
    }

    // Every segment is stored, whether or not an analysis runs on this call.
    for (const seg of segments) {
      state.conversationState.addTranscriptSegment(seg.speaker, seg.text, seg.voice);
    }
    state.pendingSegments += segments.length;

    if (state.walkAwayLimit) {
      const stamp = new Date(now).toISOString();
      for (const seg of segments) {
        if (seg.speaker !== "them") continue;
        const before = state.walkAway;
        state.walkAway = applyTripwire(state.walkAway, state.walkAwayLimit, seg.text, stamp);
        if (state.walkAway !== before) state.version++;
      }
    }

    // A browser has the live stream open: answer now, and push the analysis when it's ready.
    if (hasSubscribers(meetingId)) {
      scheduleAnalysis(meetingId, state);
      return json({
        analyzed: false,
        streaming: true,
        insights: takeUndelivered(state),
        ...snapshot(state),
        // A failed analysis put its batch back; the browser keeps checking in until it's covered.
        pending: state.failedAnalyses > 0 && state.pendingSegments > 0,
      });
    }

    // Fallback without a stream: rate-limit the LLM, not the transcript. If an analysis is running
    // or ran recently, the new segments wait in the conversation and are covered by the next one.
    const sinceLast = now - state.lastAnalysisAt;
    if (state.pendingSegments === 0 || state.analysisInFlight || sinceLast < MIN_ANALYSIS_INTERVAL_MS) {
      return json({
        analyzed: false,
        insights: takeUndelivered(state),
        ...snapshot(state),
        pending: state.pendingSegments > 0,
        retryAfterMs: state.analysisInFlight ? MIN_ANALYSIS_INTERVAL_MS : Math.max(0, MIN_ANALYSIS_INTERVAL_MS - sinceLast),
      });
    }

    const insights = await runAnalysis(meetingId, state);
    return json({
      analyzed: true,
      insights: [...takeUndelivered(state), ...insights],
      ...snapshot(state),
      pending: state.pendingSegments > 0,
    });

  } catch (error) {
    console.error("[/api/analyze] Error:", error);
    if (error instanceof UsageCapError) {
      return json({ error: error.message, capReached: true }, 402);
    }
    const reason = classifyClaudeError(error);
    return json({ error: "Live monitor agent failed", reason, message: String(error) }, statusForClaudeFailure(reason));
  }
}
