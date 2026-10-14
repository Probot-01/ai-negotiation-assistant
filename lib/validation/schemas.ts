/**
 * lib/validation/schemas.ts
 *
 * Zod schemas for API request bodies. Route files can only export handlers and
 * route config in Next.js, so the schemas live here where tests can import them.
 */

import { z } from "zod";
import { isValidMeetingId } from "@/lib/security/meetingId";

export const meetingIdSchema = z.string().refine(isValidMeetingId, "Invalid meetingId");

/** POST /api/query: a question asked during a live meeting. */
export const QueryPayloadSchema = z.object({
  meetingId: meetingIdSchema,
  question: z.string().trim().min(1, "Ask a question").max(2000, "Questions are limited to 2,000 characters"),
  transcript: z.string().max(2_000_000, "Transcript is too long").optional(),
});

/** POST /api/ingest: text to chunk, embed and add to the meeting's knowledge base. */
export const MAX_INGEST_CHARS = 500_000;

export const IngestPayloadSchema = z.object({
  meetingId: meetingIdSchema,
  text: z.string().min(1).max(MAX_INGEST_CHARS, `Text is limited to ${MAX_INGEST_CHARS.toLocaleString("en-US")} characters`),
  sourceType: z.enum(["research", "upload", "transcript"]),
  /** Extra chunk metadata (e.g. the uploaded file name). Chroma stores only primitives. */
  sourceMetadata: z
    .record(z.string().max(100), z.union([z.string().max(1000), z.number(), z.boolean()]))
    .refine((m) => Object.keys(m).length <= 20, "At most 20 metadata fields")
    .optional(),
});

/**
 * Research sent back by the client to rerun only the strategy step (POST /api/research
 * with `research`). It came from our own pipeline, but it round-trips through the
 * browser, so shapes and sizes are checked before it reaches the prompt. Empty
 * research is valid: it is what the pipeline produces when web search is down.
 */
export const RetryResearchSchema = z.object({
  sources: z.array(z.object({
    id: z.string().min(1).max(200),
    title: z.string().max(500),
    url: z.string().max(2000),
    snippet: z.string().max(5000),
    publishedDate: z.string().max(50).optional(),
    sourceType: z.enum(["news", "filing", "job_posting", "social", "review", "other"]),
  })).max(60),
  findings: z.array(z.object({
    claim: z.string().max(2000),
    supportingSourceIds: z.array(z.string().max(200)).max(20),
    confidence: z.enum(["high", "medium", "low"]),
  })).max(30),
  entitiesFound: z.array(z.object({
    id: z.string().min(1).max(200),
    name: z.string().min(1).max(300),
    type: z.enum(["person", "company", "product", "financial_figure", "date"]),
    attributes: z.record(z.string().max(100), z.union([z.string().max(1000), z.number(), z.boolean(), z.null()])),
    relatedClaims: z.array(z.string().max(1000)).max(20),
    sourceId: z.string().min(1).max(200),
  })).max(100),
  gaps: z.array(z.string().max(500)).max(30),
});
