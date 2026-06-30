/**
 * types/research.ts
 *
 * Structures representing the output of the Research Agent.
 *
 * ResearchSummary IS an LLM output — Claude returns it as JSON.
 * Therefore it has BOTH a TypeScript interface AND a Zod schema.
 * The Zod schema is the runtime enforcer; the interface is the
 * compile-time enforcer. Both must stay in sync.
 */

import { z } from "zod";
import type { ExtractedEntity } from "./entity";

// ─── Pure TypeScript interfaces ───────────────────────────────────────────────

export type SourceType =
  | "news"
  | "filing"
  | "job_posting"
  | "social"
  | "review"
  | "other";

export interface ResearchSource {
  /** Stable UUID assigned on creation — used as a foreign key in findings */
  id: string;
  /** Human-readable title of the source (article headline, filing name, etc.) */
  title: string;
  /** Full URL to the source */
  url: string;
  /** A 1–3 sentence excerpt most relevant to the negotiation context */
  snippet: string;
  /** ISO 8601 date string (e.g. "2024-11-15") — optional for undated content */
  publishedDate?: string;
  /** Semantic category of the source */
  sourceType: SourceType;
}

export interface ResearchFinding {
  /**
   * A single, atomic, verifiable claim distilled from one or more sources.
   * Must be stated as a fact, not a question.
   * e.g. "Acme Corp laid off 12% of its engineering workforce in Q3 2024."
   */
  claim: string;
  /** IDs of ResearchSource entries that support this claim */
  supportingSourceIds: string[];
  /**
   * How confident the agent is in this claim given source quality and recency.
   * - high: multiple recent, credible sources agree
   * - medium: single source or slightly dated
   * - low: inferred, speculative, or very old
   */
  confidence: "high" | "medium" | "low";
}

export interface ResearchSummary {
  /** All sources the agent found and used */
  sources: ResearchSource[];
  /** Key claims extracted and synthesized from the sources */
  findings: ResearchFinding[];
  /**
   * Named entities extracted from the research corpus.
   * Populated after entity extraction pass — may be empty on first pass.
   */
  entitiesFound: ExtractedEntity[];
  /**
   * Topics the agent tried to research but could not find reliable data for.
   * e.g. ["Recent quarterly earnings", "CEO background pre-2018"]
   * Used to tell the user what intelligence is missing before the meeting.
   */
  gaps: string[];
}

// ─── Zod Schemas (LLM output enforcement) ────────────────────────────────────
// These are used at runtime to parse and validate what Claude returns.
// If Claude hallucinates a field or returns the wrong type, Zod catches it
// before the malformed data can propagate into the rest of the application.

export const ResearchSourceSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  url: z.string().url(),
  snippet: z.string().min(10),
  publishedDate: z.string().optional(),
  sourceType: z.enum(["news", "filing", "job_posting", "social", "review", "other"]),
});

export const ResearchFindingSchema = z.object({
  claim: z.string().min(10, "A finding must be a complete claim sentence"),
  supportingSourceIds: z.array(z.string()).min(1, "Every finding needs at least one source"),
  confidence: z.enum(["high", "medium", "low"]),
});

/**
 * ExtractedEntitySchema — inlined here to avoid a circular dependency.
 * entity.ts does not import zod so we define the schema alongside
 * the types that reference it.
 */
export const ExtractedEntitySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.enum(["person", "company", "product", "financial_figure", "date"]),
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  relatedClaims: z.array(z.string()),
  sourceId: z.string().min(1),
});

export const ResearchSummarySchema = z.object({
  sources: z.array(ResearchSourceSchema).min(1, "Research must include at least one source"),
  findings: z.array(ResearchFindingSchema).min(1, "Research must produce at least one finding"),
  entitiesFound: z.array(ExtractedEntitySchema),
  gaps: z.array(z.string()),
});

/** Inferred type from schema — identical to ResearchSummary interface above */
export type ResearchSummaryOutput = z.infer<typeof ResearchSummarySchema>;
