/**
 * types/insight.ts
 *
 * Real-time insight surfaced by the Live Monitor Agent during a meeting.
 *
 * LiveInsight IS an LLM output — Claude returns these in near-real-time
 * as it processes transcript chunks. The Zod schema enforces structure
 * before insights are rendered in the UI or stored.
 *
 * The `tier` field drives how urgently the UI presents the insight:
 * - interrupt: Show immediately, requires user attention now
 * - pause: Show at next natural break in conversation
 * - query:  Surface quietly, user can read when ready
 */

import { z } from "zod";
import { TECHNIQUE_IDS, type TechniqueId } from "@/lib/prompts/playbook";

// ─── TypeScript Interface ─────────────────────────────────────────────────────

export type InsightType =
  | "opportunity"  // A moment to advance our position
  | "warning"      // Counterparty using a tactic or making a concerning move
  | "question"     // A suggested question to ask right now
  | "flag"         // Something to note for the debrief (not urgent)
  | "commitment";  // Counterparty just made a commitment — capture it

export type InsightTier =
  | "interrupt"   // Show immediately — cannot wait
  | "pause"       // Show at next natural pause
  | "query";      // Surfaced quietly, non-urgent

export interface LiveInsight {
  /** UUID — used to deduplicate and track which insights were acted on */
  id: string;
  /** Semantic classification of what kind of insight this is */
  type: InsightType;
  /**
   * The coaching text to display to the user.
   * Should be concise (1-2 sentences max for interrupt/pause tier).
   * Can be longer for query tier.
   */
  text: string;
  /** How urgently this should be surfaced in the UI */
  tier: InsightTier;
  /**
   * IDs of ExtractedEntity entries this insight relates to.
   * Used to cross-reference with the research knowledge graph.
   */
  relatedEntityIds: string[];
  /** ISO timestamp of when this insight was generated */
  timestamp: string;
  /**
   * The verbatim excerpt from the transcript that triggered this insight.
   * Optional — not all insights are tied to a specific quote.
   * When present, the UI can highlight this text in the transcript.
   */
  sourceQuote?: string;
  /**
   * The playbook move this tip coaches (lib/prompts/playbook.ts), e.g. "label" or
   * "golden_bridge". Missing when the tip is not a named move, and on older insights.
   */
  technique?: TechniqueId;
}

// ─── Zod Schema (LLM output enforcement) ─────────────────────────────────────

export const LiveInsightSchema = z.object({
  id: z.string().uuid("Insight ID must be a valid UUID"),

  type: z.enum(["opportunity", "warning", "question", "flag", "commitment"]),

  text: z
    .string()
    .min(10, "Insight text must be meaningful")
    .max(500, "Insight text must be concise — max 500 chars"),

  tier: z.enum(["interrupt", "pause", "query"]),

  relatedEntityIds: z.array(z.string()),

  timestamp: z
    .string()
    .datetime({ message: "Timestamp must be a valid ISO 8601 datetime" }),

  sourceQuote: z.string().max(300).optional(),

  technique: z.enum(TECHNIQUE_IDS as [TechniqueId, ...TechniqueId[]]).optional(),
});

export const LiveInsightArraySchema = z.object({
  insights: z
    .array(LiveInsightSchema)
    .min(0)
    .max(5, "Return at most 5 insights per transcript chunk to avoid overwhelming the user"),
});

export type LiveInsightOutput = z.infer<typeof LiveInsightSchema>;
export type LiveInsightArrayOutput = z.infer<typeof LiveInsightArraySchema>;
