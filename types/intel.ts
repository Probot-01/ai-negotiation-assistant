/**
 * types/intel.ts
 *
 * Negotiation intelligence: the "deep read" of a meeting's transcript, connected to the
 * prep brief, uploaded documents, earlier meetings with the same counterparty and what
 * they promised before. Every insight says whether it is a confirmed fact, an inference
 * or speculation, and carries the evidence it rests on, checked against the source text.
 */
import { z } from "zod";
import { isValidMeetingId } from "@/lib/security/meetingId";
import { ConcessionSchema, DealTermSchema, PersonReadSchema } from "@/types/agents";

export const INTEL_CATEGORIES = [
  "leverage",
  "unstated_interest",
  "inconsistency",
  "position_shift",
  "opportunity",
  "risk",
  "decision_dynamics",
  "overlooked_detail",
  "cross_meeting",
  "assumption_check",
] as const;
export type IntelCategory = (typeof INTEL_CATEGORIES)[number];

export const INTEL_BASES = ["fact", "inference", "speculation"] as const;
export type IntelBasis = (typeof INTEL_BASES)[number];

export const INTEL_IMPACTS = ["critical", "high", "medium", "low"] as const;
export type IntelImpact = (typeof INTEL_IMPACTS)[number];

export const EVIDENCE_SOURCES = ["transcript", "past_meeting", "brief", "research", "document"] as const;
export type EvidenceSource = (typeof EVIDENCE_SOURCES)[number];

export interface IntelEvidence {
  source: EvidenceSource;
  /** Exact words from the source. */
  quote: string;
  /** Who said it, which document, which past meeting. */
  ref: string;
  /** The quote was found in the text we gave Claude. False: treat it as a paraphrase at best. */
  verified: boolean;
}

export interface IntelInsight {
  id: string;
  category: IntelCategory;
  title: string;
  insight: string;
  basis: IntelBasis;
  confidence: "high" | "medium" | "low";
  impact: IntelImpact;
  evidence: IntelEvidence[];
  /** What to do or say about it. */
  action: string;
  /** Compared with the previous deep read of this meeting. */
  status: "new" | "updated" | "unchanged";
  /** Claude called it a fact but none of its quotes could be found, so it is shown as an inference. */
  downgraded?: boolean;
}

export interface IntelInterest {
  who: string;
  kind: "priority" | "constraint" | "concern" | "expectation" | "commitment";
  interest: string;
  /** Said out loud (true) or read between the lines (false). */
  stated: boolean;
  evidence: string;
}

export interface IntelPositionShift {
  term: string;
  who: string;
  from: string;
  to: string;
  quote: string;
  verified: boolean;
}

export interface IntelReport {
  mode: "live" | "final";
  generatedAt: string;
  /** Words of transcript this read covered. */
  wordsAnalyzed: number;
  /** The one thing that matters most right now. */
  headline: string;
  /** Where the negotiation stands and how it has moved. */
  situation: string;
  insights: IntelInsight[];
  interests: IntelInterest[];
  positionShifts: IntelPositionShift[];
  assumptionsToChallenge: { assumption: string; challenge: string }[];
  questionsToAsk: { question: string; why: string }[];
  /** Earlier insights the new evidence no longer supports. */
  retracted: { title: string; why: string }[];
  /** What we would need to know but the evidence doesn't show. */
  evidenceGaps: string[];
  /** Which sources this read could draw on, so the user knows what it saw. */
  sourcesUsed: {
    pastMeetings: number;
    documents: number;
    hadBrief: boolean;
    /** Retrieval problems (Chroma down, no past meetings): the read went ahead without them. */
    notes: string[];
  };
}

export interface SavedIntel {
  live?: IntelReport;
  final?: IntelReport;
}

/** ~2 MB of text, the same ceiling as the recap. */
export const MAX_INTEL_TRANSCRIPT_CHARS = 2_000_000;

export const IntelRequestSchema = z.object({
  meetingId: z.string().refine(isValidMeetingId, "Invalid meetingId"),
  mode: z.enum(["live", "final"]),
  transcript: z.string().max(MAX_INTEL_TRANSCRIPT_CHARS),
  setup: z.record(z.string(), z.unknown()),
  strategy: z.record(z.string(), z.unknown()).nullable().optional(),
  research: z.record(z.string(), z.unknown()).nullable().optional(),
  dealSheet: z.array(DealTermSchema).max(100).optional().default([]),
  concessions: z.array(ConcessionSchema).max(200).optional().default([]),
  people: z.array(PersonReadSchema).max(20).optional().default([]),
});
export type IntelRequest = z.infer<typeof IntelRequestSchema>;
