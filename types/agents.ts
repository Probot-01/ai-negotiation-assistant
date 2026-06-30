import { z } from "zod";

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

export const AnalyzeRequestSchema = z.object({
  /** The latest chunk of transcript text */
  transcriptChunk: z.string().min(1),
  /** Full conversation history so far (summarized) */
  conversationSummary: z.string().optional(),
  /** Original strategy/objectives from setup */
  sessionContext: z.string().optional(),
});

export type AnalyzeRequest = z.infer<typeof AnalyzeRequestSchema>;

export interface AnalyzeResult {
  sentiment: "positive" | "neutral" | "negative" | "tense";
  detectedTactics: string[];
  suggestedResponses: string[];
  alertLevel: "none" | "low" | "medium" | "high";
  alertReason?: string;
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
