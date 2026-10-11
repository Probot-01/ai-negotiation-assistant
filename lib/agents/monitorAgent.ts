import { FAST_MODEL, generateJson, type SystemPrompt } from "@/lib/llm";
import type { ConversationState } from "./conversationState";
import { analyzeSentiment } from "@/lib/agents/sentimentAnalyzer";
import { queryGraph } from "@/lib/db/knowledgeGraph";
import { retrieveContext } from "@/lib/rag/retrieve";
import type { LiveInsight } from "@/types/insight";
import type { Concession, DealTerm, WalkAwayStatus } from "@/types/agents";
import { findQuoteSpeaker, isNearDuplicate, normalizeText } from "./liveChecks";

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
          sourceQuote: { type: "string", description: "The exact words from the transcript this insight is about, copied verbatim. Empty string if none." }
        },
        required: ["type", "text", "tier", "relatedEntityIds", "speaker", "sourceQuote"],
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
  required: ["insights", "dealSheet", "concessions", "walkAway"],
  additionalProperties: false
};

export type RawDealTerm = Omit<DealTerm, "updatedAt">;
export type RawWalkAway = Omit<WalkAwayStatus, "updatedAt">;
type RawConcession = Omit<Concession, "id" | "timestamp"> & { quote: string };
type RawInsight = Omit<LiveInsight, "id" | "timestamp"> & { speaker: "us" | "them" | "none"; sourceQuote: string };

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
}

export interface MonitorResult {
  insights: LiveInsight[];
  dealSheet: RawDealTerm[];
  walkAway: RawWalkAway;
  /** Concessions new in this analysis (already de-duplicated against ctx.concessions). */
  newConcessions: Concession[];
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
    const peopleBlock = people.length
      ? `\nPEOPLE ON THEIR SIDE: ${people.join("; ")}. Their lines are labeled with the speaker's name. When a tip is about something one of them said or wants, name that person (e.g. "Ask Priya..."), and keep in mind their role.\n`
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
3. A specific, askable question that would advance our position right now (tier: pause)
4. A pattern worth noting if sentiment signals are notable (tier: pause)

Every insight must be traceable to something specific just said or a specific retrieved fact. Never give generic advice. For each insight, set speaker to who said the words it is about and copy those exact words into sourceQuote. For a commitment, the quote must be the sentence where the commitment was made.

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
      const said = theirSpeaker?.trim().toLowerCase();
      const person = said ? people.find(p => p.toLowerCase() === said || p.toLowerCase().startsWith(`${said},`)) : undefined;
      return person ? { ...term, theirSpeaker: person } : term;
    });

    return { insights, dealSheet, walkAway: result.walkAway, newConcessions };
  }
}
