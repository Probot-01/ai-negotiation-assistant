import { FAST_MODEL, generateJson, type SystemPrompt } from "@/lib/llm";
import type { ConversationState } from "./conversationState";
import { analyzeSentiment } from "@/lib/agents/sentimentAnalyzer";
import { queryGraph } from "@/lib/db/knowledgeGraph";
import { retrieveContext } from "@/lib/rag/retrieve";
import type { LiveInsight } from "@/types/insight";
import type { Concession, DealTerm, PersonRead, Stance, WalkAwayStatus } from "@/types/agents";
import { findQuoteSpeaker, isNearDuplicate, normalizeText } from "./liveChecks";
import { TECHNIQUE_IDS, isTechniqueId } from "@/lib/prompts/playbook";

const INSIGHT_TYPES = ["opportunity", "warning", "question", "flag", "commitment"];
const INSIGHT_TIERS = ["interrupt", "pause", "query"];

/**
 * HARD RULE: This agent must NEVER be tempted to pad its output to seem more useful. 
 * An empty array is a valid and often correct response. The product fails if users 
 * learn to ignore the panel because it's noisy.
 */

const INSIGHTS_SCHEMA = {
  type: "object",
  properties: {
    insights: {
      type: "array",
      description: "Max 3 insights. Can be empty if nothing notable happened.",
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["opportunity", "warning", "question", "flag", "commitment"] },
          text: { type: "string" },
          tier: { type: "string", enum: ["interrupt", "pause", "query"] },
          relatedEntityIds: { type: "array", items: { type: "string" } },
          speaker: { type: "string", enum: ["us", "them", "none"], description: "Who said the words this insight is about." },
          sourceQuote: { type: "string", description: "The exact words from the transcript this insight is about, copied verbatim. Empty string if none." },
          technique: { type: "string", enum: [...TECHNIQUE_IDS, "none"], description: "The playbook move this tip coaches, or none." }
        },
        required: ["type", "text", "tier", "relatedEntityIds", "speaker", "sourceQuote", "technique"],
        additionalProperties: false
      }
    },
    dealSheet: {
      type: "array",
      description: "The complete, updated deal sheet: every term negotiated so far, including unchanged ones from the previous sheet.",
      items: {
        type: "object",
        properties: {
          term: { type: "string", description: "Short name, e.g. Price, Delivery timeline, Seats included." },
          category: { type: "string", enum: ["price", "timeline", "scope", "payment", "legal", "other"] },
          ourPosition: { type: "string", description: "Our latest stated position, with numbers. Empty string if not stated." },
          theirPosition: { type: "string", description: "Their latest stated position, with numbers. Empty string if not stated." },
          theirSpeaker: { type: "string", description: "Name of the person on their side who stated their position, exactly as labeled in the transcript. Empty string if unnamed or not stated." },
          status: { type: "string", enum: ["open", "converging", "agreed", "stalled"] }
        },
        required: ["term", "category", "ourPosition", "theirPosition", "theirSpeaker", "status"],
        additionalProperties: false
      }
    },
    concessions: {
      type: "array",
      description: "Only NEW concessions made in the live conversation that are not in the already-logged list. Usually empty.",
      items: {
        type: "object",
        properties: {
          side: { type: "string", enum: ["us", "them"], description: "The side that gave ground." },
          term: { type: "string", description: "Deal sheet term it applies to." },
          from: { type: "string", description: "Their previous position on the term. Empty if unknown." },
          to: { type: "string", description: "Their new position." },
          inReturn: { type: "string", description: "What the conceding side got in exchange. Empty string if nothing." },
          quote: { type: "string", description: "Exact words from the transcript where the concession was made." }
        },
        required: ["side", "term", "from", "to", "inReturn", "quote"],
        additionalProperties: false
      }
    },
    people: {
      type: "array",
      description: "Your read of each NAMED person on their side who has spoken. Empty if no one on their side is named.",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "The person's label exactly as given under PEOPLE ON THEIR SIDE." },
          stance: { type: "string", enum: ["supportive", "neutral", "resistant"], description: "How they feel about our proposal, from what they said." },
          caresAbout: { type: "string", description: "In under 12 words, what they care about most, from what they said." }
        },
        required: ["name", "stance", "caresAbout"],
        additionalProperties: false
      }
    },
    walkAway: {
      type: "object",
      description: "How their current offer compares to our walk-away point.",
      properties: {
        level: { type: "string", enum: ["unknown", "safe", "approaching", "crossed"] },
        term: { type: "string" },
        theirOffer: { type: "string" },
        ourLimit: { type: "string" },
        explanation: { type: "string" }
      },
      required: ["level", "term", "theirOffer", "ourLimit", "explanation"],
      additionalProperties: false
    }
  },
  required: ["insights", "dealSheet", "concessions", "people", "walkAway"],
  additionalProperties: false
};

export type RawDealTerm = Omit<DealTerm, "updatedAt">;
export type RawWalkAway = Omit<WalkAwayStatus, "updatedAt">;
type RawConcession = Omit<Concession, "id" | "timestamp"> & { quote: string };
type RawPerson = { name: string; stance: Exclude<Stance, "unclear">; caresAbout: string };
type RawInsight = Omit<LiveInsight, "id" | "timestamp" | "technique"> & { speaker: "us" | "them" | "none"; sourceQuote: string; technique?: string };

export interface MonitorContext {
  /** The user's walk-away condition from setup, verbatim. */
  walkAwayCondition: string;
  /** The deal sheet as of the previous analysis. */
  dealSheet: DealTerm[];
  /** The walk-away status as of the previous analysis. */
  walkAway: WalkAwayStatus | null;
  /** Concessions logged so far. */
  concessions: Concession[];
  /** Texts of insights already shown in this meeting, newest last, so they aren't repeated. */
  recentInsights: string[];
  /** The user's thumbs up/down on earlier tips. */
  feedback?: { text: string; vote: "up" | "down" }[];
  /** The previous read of each named person on their side. */
  people?: PersonRead[];
}

export interface MonitorResult {
  insights: LiveInsight[];
  dealSheet: RawDealTerm[];
  walkAway: RawWalkAway;
  /** Concessions new in this analysis (already de-duplicated against ctx.concessions). */
  newConcessions: Concession[];
  /** This analysis's read of the named people who spoke; names checked against the user's. */
  people: RawPerson[];
}

/** The user's label for a person the model named: exact, or the name before the title ("Priya" for "Priya, CFO"). */
function matchPerson(people: string[], said: string | undefined): string | undefined {
  const key = said?.trim().toLowerCase();
  if (!key) return undefined;
  return people.find(p => p.toLowerCase() === key || p.toLowerCase().startsWith(`${key},`));
}

export class MonitorAgent {
  async analyze(
    conversationState: ConversationState, 
    meetingId: string, 
    cachedSystemPrompt: SystemPrompt,
    ctx: MonitorContext
  ): Promise<MonitorResult> {
    // Run 1, 2, 3 in parallel
    const [sentimentSignal, graphData, ragChunks] = await Promise.all([
      Promise.resolve(analyzeSentiment(conversationState.recentTurns)),
      Promise.resolve(queryGraph(meetingId, conversationState.extractMentionedNames())),
      retrieveContext(meetingId, conversationState.getFullContext()).catch(err => {
        console.warn('[MonitorAgent] RAG context retrieval failed:', err.message);
        return [];
      })
    ]);

    const recentTurnsFormatted = conversationState.recentTurns
      .map(t => conversationState.formatTurn(t))
      .join('\n');

    const people = Array.from(new Set(Object.values(conversationState.speakerNames)));
    const voiceWithRole = (person: string) =>
      Object.entries(conversationState.speakerNames).find(([voice, name]) => name === person && conversationState.speakerRoles[voice])?.[0];
    const peopleList = people
      .map(p => {
        const voice = voiceWithRole(p);
        return voice ? `${p} [${conversationState.speakerRoles[voice]}]` : p;
      })
      .join("; ");
    const previousReads = (ctx.people ?? []).filter(r => people.includes(r.name));
    const peopleBlock = people.length
      ? `\nPEOPLE ON THEIR SIDE: ${peopleList}. Their lines are labeled with the speaker's name; a part in the deal set by the user is in brackets. When a tip is about something one of them said or wants, name that person (e.g. "Ask Priya..."), and keep in mind their role. Aim persuasion at the decision maker, answer a blocker's objection before it hardens, and lean on a champion to carry our case.
Previous read of them: ${previousReads.length ? previousReads.map(r => `${r.name}: ${r.stance}, cares about ${r.caresAbout || "?"}`).join("; ") : "none yet"}.
In "people", give your current read of each of them who has spoken: stance toward our proposal and what they care about most, both based on what they actually said. Keep the previous read unless what they said since changes it.\n`
      : "";

    const ragFormatted = ragChunks
      .map((c, i) => `[Fact ${i+1}] ${c.text}`)
      .join('\n');

    const graphFormatted = graphData
      .map(g => `${g.entity.name}: ${JSON.stringify(g.entity.attributes)} (Related: ${g.related.map(r => r.name).join(', ')})`)
      .join('\n');

    const previousSheet = ctx.dealSheet.length
      ? ctx.dealSheet
          .map(t => `- ${t.term} [${t.category}, ${t.status}] us: ${t.ourPosition || "(not stated)"} | them: ${t.theirPosition || "(not stated)"}${t.theirSpeaker ? ` (said by ${t.theirSpeaker})` : ""}`)
          .join('\n')
      : "Empty so far.";
    const previousWalkAway = ctx.walkAway
      ? `${ctx.walkAway.level}: ${ctx.walkAway.explanation}`
      : "unknown";

    const loggedConcessions = ctx.concessions.length
      ? ctx.concessions.map(c => `- ${c.side.toUpperCase()} on ${c.term}: ${c.from || "?"} -> ${c.to}${c.inReturn ? ` (got: ${c.inReturn})` : " (nothing in return)"}`).join('\n')
      : "None yet.";
    const alreadyShown = ctx.recentInsights.length
      ? ctx.recentInsights.slice(-12).map(t => `- ${t}`).join('\n')
      : "Nothing yet.";

    const helpful = (ctx.feedback ?? []).filter(f => f.vote === "up").slice(-5);
    const unhelpful = (ctx.feedback ?? []).filter(f => f.vote === "down").slice(-5);
    const feedbackBlock = helpful.length || unhelpful.length
      ? `\nUSER FEEDBACK ON EARLIER TIPS (adjust to it):\n${helpful.map(f => `- Helpful: ${f.text}`).join('\n')}${helpful.length && unhelpful.length ? '\n' : ''}${unhelpful.map(f => `- Not helpful, avoid this kind of tip: ${f.text}`).join('\n')}\n`
      : "";

    const userMessage = `EARLIER IN THE CONVERSATION (summary):
${conversationState.compressedSummary || "Nothing earlier."}

LIVE CONVERSATION (most recent):
${recentTurnsFormatted || "None yet."}
${peopleBlock}
RELEVANT BACKGROUND (from research):
${ragFormatted || "No relevant background found."}

ENTITIES MENTIONED:
${graphFormatted || "No known entities mentioned."}

CONVERSATION SIGNALS:
- Hedge score: ${sentimentSignal.hedgeScore} (counterparty)
- Resistance level: ${sentimentSignal.resistanceLevel}
- Enthusiasm markers: ${sentimentSignal.enthusiasmMarkers}

Analyze this moment in the negotiation. Return AT MOST 3 insights. Return an EMPTY ARRAY if nothing notable has happened — it is completely acceptable and often correct to return nothing. Prioritize:
1. Any commitment or concession just made by either party (tier: interrupt)
2. Any contradiction between what's being said and what we know from research (tier: interrupt)
3. A pressure tactic they just used (tier: interrupt), with the playbook response
4. A playbook move the moment calls for: they anchored, said no, pushed back, got emotional, asked for a concession, revealed a priority we can trade on, or the talk is stuck (tier: pause)
5. A specific, askable question that would advance our position right now, phrased as a calibrated "how/what" question (tier: pause)
6. A pattern worth noting if sentiment signals are notable (tier: pause)

Every insight must be traceable to something specific just said or a specific retrieved fact. Never give generic advice. When a tip coaches a move, put the exact words for the user to say in quotes, and set technique to that move's id from the playbook (otherwise "none"). For each insight, set speaker to who said the words it is about and copy those exact words into sourceQuote. For a commitment, the quote must be the sentence where the commitment was made.

ALREADY SHOWN TO THE USER (do not repeat these or reword them):
${alreadyShown}
${feedbackBlock}
CONCESSIONS. Already logged:
${loggedConcessions}
Return only NEW concessions: a side moving its position toward the other side on a term (lowering a price, extending a deadline, adding scope, softening terms). Record what the conceding side got in return, or an empty string if it got nothing. Do not log opening positions as concessions.

DEAL SHEET. Previous deal sheet:
${previousSheet}
Return the full updated deal sheet. Keep every previous term (update it only if the conversation changed it), and add any new term either side put a concrete position on (price, timeline, scope, payment terms, legal terms, etc.). Positions are the latest thing each side said, quoted with their numbers, not your interpretation. A term is "agreed" only when both sides explicitly accepted the same position. Do not invent terms that weren't discussed.

WALK-AWAY CHECK. Our walk-away point: ${ctx.walkAwayCondition || "(not provided)"}
Previous level: ${previousWalkAway}
Compare THEIR latest offer on the term our walk-away point covers to that point:
- "crossed": their offer is at or worse than our walk-away point.
- "approaching": their offer is within roughly 10% of it, or they are moving toward it.
- "safe": their offer is clearly better than our walk-away point.
- "unknown": they haven't made an offer on that term yet, or we have no walk-away point.
Keep the previous level unless the conversation gives a reason to change it. Fill theirOffer with what they said (empty if none) and ourLimit with our walk-away point in a few words.`;

    const result = await generateJson<{
      insights: RawInsight[];
      people: RawPerson[];
      dealSheet: RawDealTerm[];
      concessions: RawConcession[];
      walkAway: RawWalkAway;
    }>({
      label: "MonitorAgent",
      model: FAST_MODEL,
      effort: "low",
      maxTokens: 6000,
      system: cachedSystemPrompt,
      prompt: userMessage,
      schema: INSIGHTS_SCHEMA,
    });

    const now = new Date().toISOString();
    const turns = conversationState.recentTurns;

    // Drop malformed insights and anything that repeats what the user has already seen.
    const accepted: RawInsight[] = [];
    for (const raw of result.insights ?? []) {
      if (!raw || typeof raw.text !== "string" || raw.text.trim().length < 10) continue;
      if (!INSIGHT_TYPES.includes(raw.type) || !INSIGHT_TIERS.includes(raw.tier)) continue;
      const seen = [...ctx.recentInsights, ...accepted.map(a => a.text)];
      if (seen.some(t => isNearDuplicate(t, raw.text))) continue;
      accepted.push(raw);
      if (accepted.length === 3) break;
    }

    const insights: LiveInsight[] = [];
    for (const raw of accepted) {
      const match = findQuoteSpeaker(turns, raw.sourceQuote);
      const insight: LiveInsight = {
        id: crypto.randomUUID(),
        type: raw.type,
        text: raw.text.trim(),
        tier: raw.tier,
        relatedEntityIds: Array.isArray(raw.relatedEntityIds) ? raw.relatedEntityIds : [],
        timestamp: now,
        // Only show a quote we could find in the transcript.
        ...(match ? { sourceQuote: raw.sourceQuote.trim() } : {}),
        ...(isTechniqueId(raw.technique) ? { technique: raw.technique } : {}),
      };

      if (insight.type === "commitment") {
        const text = match ? raw.sourceQuote.trim() : insight.text;
        const duplicate = conversationState.commitments.some(c => isNearDuplicate(c.text, text));
        if (duplicate) continue;
        conversationState.commitments.push({
          id: insight.id,
          // The transcript decides who said it; the model's label is the fallback.
          speaker: match?.speaker ?? (raw.speaker === "us" ? "us" : "them"),
          text,
          timestamp: now,
          confirmed: false,
          quoteVerified: Boolean(match),
          ...(match?.voice !== undefined ? { speakerVoice: match.voice } : {}),
        });
      }
      insights.push(insight);
    }

    const newConcessions: Concession[] = [];
    for (const raw of result.concessions ?? []) {
      if (!raw?.term?.trim() || !raw.to?.trim() || (raw.side !== "us" && raw.side !== "them")) continue;
      const key = `${raw.side}|${normalizeText(raw.term)}|${normalizeText(raw.to)}`;
      const known = [...ctx.concessions, ...newConcessions].some(
        c => `${c.side}|${normalizeText(c.term)}|${normalizeText(c.to)}` === key
      );
      if (known) continue;
      const match = findQuoteSpeaker(turns, raw.quote);
      newConcessions.push({
        id: crypto.randomUUID(),
        side: match?.speaker ?? raw.side,
        term: raw.term.trim(),
        from: raw.from?.trim() ?? "",
        to: raw.to.trim(),
        inReturn: raw.inReturn?.trim() ?? "",
        ...(match ? { quote: raw.quote.trim() } : {}),
        ...(match?.voice !== undefined ? { voice: match.voice } : {}),
        timestamp: now,
      });
    }

    // Only keep a speaker name the user actually gave; the model may otherwise invent one.
    const dealSheet = (result.dealSheet ?? []).map(({ theirSpeaker, ...term }) => {
      const person = matchPerson(people, theirSpeaker);
      return person ? { ...term, theirSpeaker: person } : term;
    });

    // Only people the user named, one read each; the model may otherwise invent people.
    const reads: RawPerson[] = [];
    for (const raw of result.people ?? []) {
      const person = matchPerson(people, raw?.name);
      if (!person || reads.some(r => r.name === person)) continue;
      if (!["supportive", "neutral", "resistant"].includes(raw.stance)) continue;
      reads.push({ name: person, stance: raw.stance, caresAbout: (raw.caresAbout ?? "").trim().slice(0, 300) });
    }

    return { insights, dealSheet, walkAway: result.walkAway, newConcessions, people: reads };
  }
}
