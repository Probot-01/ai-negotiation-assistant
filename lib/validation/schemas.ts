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
  sourceMetadata: z.record(z.string(), z.unknown()).optional(),
});
