import { z } from "zod";
import { DEAL_ROLES, type DealRole } from "@/lib/context/speakers";
import { isValidMeetingId } from "@/lib/security/meetingId";

// ─── Research Agent ───────────────────────────────────────────────────────────

export const ResearchRequestSchema = z.object({
  /** ID of the meeting this research is scoped to */
  meetingId: z.string().min(1),
  /** Name of the counterparty company or individual */
  counterparty: z.string().min(1),
  /** Optional industry vertical for scoped research */
  industry: z.string().optional(),
  /** Specific topics or questions to research */
  topics: z.array(z.string()).optional(),
});

export type ResearchRequest = z.infer<typeof ResearchRequestSchema>;

export interface ResearchResult {
  counterparty: string;
  summary: string;
  keyFindings: string[];
  recentNews: NewsItem[];
  riskFactors: string[];
  sources: Source[];
  generatedAt: string;
}

// ─── Strategy Agent ───────────────────────────────────────────────────────────

export const StrategyRequestSchema = z.object({
  /** ID of the meeting this strategy is scoped to */
  meetingId: z.string().min(1),
  /** Your objectives for the negotiation */
  objectives: z.array(z.string()).min(1),
  /** Counterparty profile (from research) */
  counterpartyProfile: z.string().optional(),
  /** Your BATNA (Best Alternative To Negotiated Agreement) */
  batna: z.string().optional(),
  /** Known constraints (budget, timeline, etc.) */
  constraints: z.array(z.string()).optional(),
  /** Relevant documents retrieved from vector store */
  ragContext: z.array(z.string()).optional(),
});

export type StrategyRequest = z.infer<typeof StrategyRequestSchema>;

export interface StrategyResult {
  openingPosition: string;
  concessionLadder: ConcessionStep[];
  redLines: string[];
  tacticRecommendations: string[];
  anticipatedCounterpartyMoves: string[];
}

// ─── Live Monitor / Analyze Agent ────────────────────────────────────────────

export const TranscriptSegmentSchema = z.object({
  speaker: z.enum(["us", "them"]),
  text: z.string().min(1),
  /** Which voice on their side said it, so a name the user gives later applies to it. */
  voice: z.string().max(20).optional(),
});

/** A deal sheet term as the browser keeps it (see DealTerm). */
export const DealTermSchema = z.object({
  term: z.string().max(200),
  category: z.enum(["price", "timeline", "scope", "payment", "legal", "other"]),
  ourPosition: z.string().max(1000),
  theirPosition: z.string().max(1000),
  theirSpeaker: z.string().max(200).optional(),
  status: z.enum(["open", "converging", "agreed", "stalled"]),
  updatedAt: z.string().max(40),
});

/** A logged concession as the browser keeps it (see Concession). */
export const ConcessionSchema = z.object({
  id: z.string().max(100),
  side: z.enum(["us", "them"]),
  term: z.string().max(200),
  from: z.string().max(1000),
  to: z.string().max(1000),
  inReturn: z.string().max(1000),
  quote: z.string().max(2000).optional(),
  voice: z.string().max(20).optional(),
  timestamp: z.string().max(40),
});

/**
 * Live state the browser kept (it survives a page refresh). Sent with the meeting plan when the
 * server has lost its session, so a server restart doesn't wipe the deal sheet or commitments.
 */
/** How one named person on their side seems to feel about our proposal, read live by the coach. */
export const PersonReadSchema = z.object({
  /** The label the user gave, e.g. "Priya, CFO". */
  name: z.string().max(120),
  dealRole: z.enum(DEAL_ROLES).optional(),
  stance: z.enum(["supportive", "neutral", "resistant", "unclear"]),
  /** A few words on what they care about most, e.g. "price certainty over 3 years". */
  caresAbout: z.string().max(300),
  updatedAt: z.string().max(40),
});

const LiveResumeSchema = z.object({
  turns: z.array(TranscriptSegmentSchema).max(300).default([]),
  dealSheet: z.array(DealTermSchema).max(100).default([]),
  walkAway: z
    .object({
      level: z.enum(["unknown", "safe", "approaching", "crossed"]),
      term: z.string().max(200),
      theirOffer: z.string().max(1000),
      ourLimit: z.string().max(1000),
      explanation: z.string().max(2000),
      updatedAt: z.string().max(40),
    })
    .nullable()
    .default(null),
  concessions: z.array(ConcessionSchema).max(200).default([]),
  commitments: z
    .array(
      z.object({
        id: z.string().max(100),
        speaker: z.enum(["us", "them"]),
        text: z.string().max(2000),
        timestamp: z.string().max(40),
        confirmed: z.boolean(),
        quoteVerified: z.boolean().optional(),
        speakerVoice: z.string().max(20).optional(),
      })
    )
    .max(200)
    .default([]),
  insightTexts: z.array(z.string().max(1000)).max(50).default([]),
  people: z.array(PersonReadSchema).max(20).default([]),
});

export type LiveResume = z.infer<typeof LiveResumeSchema>;

/** The deal as it stood when the meeting ended: the live deal sheet and the concession log. */
export interface DealOutcome {
  dealSheet: DealTerm[];
  concessions: Concession[];
  /** The named people on their side, with their part in the deal and how they ended up. */
  people?: PersonRead[];
}

export const AnalyzeRequestSchema = z.object({
  meetingId: z.string().refine(isValidMeetingId, "Invalid meetingId"),
  /** Every final transcript segment the client has collected since its last successful call. May be empty (flush request). */
  segments: z.array(TranscriptSegmentSchema).max(500).default([]),
  /** Names the user gave to voices on their side ("2" -> "Priya (CFO)"). Sent on every call; the latest wins. */
  speakerNames: z
    .record(z.string().max(20), z.string().max(120))
    .refine(m => Object.keys(m).length <= 20, "Too many speakers")
    .optional(),
  /** The part each named voice plays in the deal ("2" -> "decision maker"). Sent on every call; the latest wins. */
  speakerRoles: z
    .record(z.string().max(20), z.enum(DEAL_ROLES))
    .refine(m => Object.keys(m).length <= 20, "Too many speakers")
    .optional(),
  /**
   * Mic-only capture: whether diarized speaker 0 is the user ("me") or them. When it changes
   * mid-meeting, the server relabels the turns it already has.
   */
  speaker0Is: z.enum(["me", "them"]).optional(),
  /** True when the client starts a fresh live session; resets the server-side conversation. */
  isFirstCall: z.boolean().optional(),
  /** The user's meeting plan. Required when the server has no session for this meetingId (first call, or after a server restart). */
  context: z
    .object({
      setup: z.record(z.string(), z.unknown()),
      research: z.unknown().optional(),
      strategy: z.unknown().optional(),
      resume: LiveResumeSchema.optional(),
    })
    .optional(),
});

export type AnalyzeRequest = z.infer<typeof AnalyzeRequestSchema>;

export interface AnalyzeResult {
  sentiment: "positive" | "neutral" | "negative" | "tense";
  detectedTactics: string[];
  suggestedResponses: string[];
  alertLevel: "none" | "low" | "medium" | "high";
  alertReason?: string;
}

/** One negotiated term on the live deal sheet (price, timeline, scope, ...). */
export interface DealTerm {
  /** Short name of the term, e.g. "Price", "Delivery timeline". */
  term: string;
  category: "price" | "timeline" | "scope" | "payment" | "legal" | "other";
  /** Our latest stated position; empty string if we haven't stated one. */
  ourPosition: string;
  /** Their latest stated position; empty string if they haven't stated one. */
  theirPosition: string;
  /** Who on their side stated it, when the user named that person. */
  theirSpeaker?: string;
  status: "open" | "converging" | "agreed" | "stalled";
  /** ISO time the server last saw either position or the status change. */
  updatedAt: string;
}

/** "unclear" when the coach never read the person (they barely spoke, or were named late). */
export type Stance = "supportive" | "neutral" | "resistant" | "unclear";

/** The coach's live read of one named person on their side. */
export interface PersonRead {
  /** The label the user gave, e.g. "Priya, CFO". */
  name: string;
  dealRole?: DealRole;
  stance: Stance;
  /** A few words on what they care about most. */
  caresAbout: string;
  /** ISO time the stance last changed. */
  updatedAt: string;
}

export type WalkAwayLevel = "unknown" | "safe" | "approaching" | "crossed";

/** How the offer on the table compares to the user's walk-away point. */
export interface WalkAwayStatus {
  level: WalkAwayLevel;
  /** The term the walk-away point applies to, e.g. "Price". */
  term: string;
  /** Their current offer on that term, as said in the meeting. */
  theirOffer: string;
  /** The user's walk-away point, restated briefly. */
  ourLimit: string;
  /** One sentence on why this level was chosen. */
  explanation: string;
  /** ISO time the level last changed. */
  updatedAt: string;
}

/** A move by one side toward the other on a term, logged live. */
export interface Concession {
  id: string;
  side: "us" | "them";
  term: string;
  /** Position before the move; empty if unknown. */
  from: string;
  /** Position after the move. */
  to: string;
  /** What the conceding side got in return; empty if nothing. */
  inReturn: string;
  /** Verbatim words from the transcript, when the quote could be found there. */
  quote?: string;
  /** Voice on their side the quote came from (see TranscriptSegmentSchema.voice). */
  voice?: string;
  timestamp: string;
}

// ─── Recap Agent ─────────────────────────────────────────────────────────────

export const RecapRequestSchema = z.object({
  /** Complete meeting transcript */
  fullTranscript: z.string().min(1),
  /** The session objectives set during setup */
  objectives: z.array(z.string()).min(1),
  /** ISO timestamp of when the meeting started */
  meetingStartedAt: z.string().optional(),
  /** ISO timestamp of when the meeting ended */
  meetingEndedAt: z.string().optional(),
});

export type RecapRequest = z.infer<typeof RecapRequestSchema>;

export interface RecapResult {
  executiveSummary: string;
  objectivesAchieved: ObjectiveOutcome[];
  keyMoments: KeyMoment[];
  counterpartyTacticsUsed: string[];
  agreedItems: string[];
  openItems: string[];
  followUpActions: FollowUpAction[];
  nextSessionRecommendations: string[];
}

// ─── Shared Sub-types ─────────────────────────────────────────────────────────

export interface NewsItem {
  headline: string;
  source: string;
  date: string;
  relevance: "high" | "medium" | "low";
}

export interface Source {
  title: string;
  url: string;
  snippet: string;
}

export interface ConcessionStep {
  position: string;
  trigger: string;
  limit: string;
}

export interface ObjectiveOutcome {
  objective: string;
  status: "achieved" | "partial" | "not_achieved";
  notes: string;
}

export interface KeyMoment {
  timestamp?: string;
  description: string;
  impact: "positive" | "neutral" | "negative";
}

export interface FollowUpAction {
  action: string;
  owner: "you" | "counterparty" | "both";
  dueDate?: string;
}
