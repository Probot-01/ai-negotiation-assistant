import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ingestDocument } from "@/lib/rag/retrieve";
import { saveOutcome } from "@/lib/db/outcomeStore";
import { isValidMeetingId } from "@/lib/security/meetingId";
import { logger } from "@/lib/observability/logger";
import type { MeetingSetup } from "@/types/meeting";
import type { StrategyBrief } from "@/types/strategy";
import type { MeetingRecap } from "@/types/recap";

export const runtime = "nodejs";
export const maxDuration = 60;

/** The saved setup, brief and recap are stored as-is, so only their size and basic shape are checked. */
const MAX_RECORD_CHARS = 400_000;
const record = z.record(z.string(), z.unknown());

const OutcomeRequestSchema = z.object({
  meetingId: z.string().refine(isValidMeetingId, "Invalid meetingId"),
  achievedGoal: z.enum(["Yes", "Partially", "No"]),
  finalOutcome: z.string().max(5_000).optional(),
  whatToImprove: z.string().max(5_000).optional(),
  setup: record,
  strategy: record,
  recap: record,
  allowTraining: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send the outcome as JSON." }, { status: 400 });
  }

  const parsed = OutcomeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", details: parsed.error.flatten() }, { status: 400 });
  }
  const { meetingId, achievedGoal, finalOutcome, whatToImprove, setup, strategy, recap, allowTraining } = parsed.data;
  if (JSON.stringify({ setup, strategy, recap }).length > MAX_RECORD_CHARS) {
    return NextResponse.json({ error: "Outcome is too large." }, { status: 413 });
  }

  // The JSON record is what Past Meetings and counterparty memory read, so it is saved first.
  try {
    saveOutcome(meetingId, {
      achievedGoal,
      finalOutcome: finalOutcome || "",
      lessonsLearned: whatToImprove || "",
      setup: setup as unknown as MeetingSetup,
      strategy: strategy as unknown as StrategyBrief,
      recap: recap as unknown as MeetingRecap,
      allowTraining: allowTraining === true,
    });
  } catch (error) {
    logger.error("outcome.save_failed", { meetingId, error });
    return NextResponse.json({ error: "Failed to save the outcome" }, { status: 500 });
  }

  // Indexing it for search is a bonus: if ChromaDB is down the outcome is still saved.
  const ingestContent = `
OUTCOME TRACKING:
Goal Achieved: ${achievedGoal}
Final Outcome: ${finalOutcome || "Not provided"}
What To Do Differently Next Time: ${whatToImprove || "Not provided"}
  `.trim();
  try {
    // A fixed sourceId, so saving the outcome again replaces it in search instead of adding a copy.
    await ingestDocument(meetingId, ingestContent, {
      sourceId: "outcome",
      sourceType: "outcome",
      sourceDate: new Date().toISOString(),
    }, { replaceSource: true });
  } catch (error) {
    logger.warn("outcome.ingest_failed", { meetingId, error });
  }

  return NextResponse.json({ success: true });
}
