import { NextRequest, NextResponse } from "next/server";
import { RecapAgent } from "@/lib/agents/RecapAgent";
import { formatDealForRecap } from "@/lib/recap/dealSummary";
import { ingestDocument } from "@/lib/rag/retrieve";
import { isRateLimitError } from "@/lib/llm";
import type { MeetingSetup } from "@/types/meeting";
import type { StrategyBrief } from "@/types/strategy";
import type { Commitment } from "@/types/commitment";
import { isValidMeetingId } from "@/lib/security/meetingId";
import { UsageCapError, withMeeting } from "@/lib/observability/usage";
import { readFollowUps, saveFollowUpsFromRecap } from "@/lib/followups/store";
import { readRecap, saveRecap } from "@/lib/recap/store";
import { MeetingDeletedError, isMeetingDeleted } from "@/lib/privacy/tombstones";
import { z } from "zod";
import { ConcessionSchema, DealTermSchema, PersonReadSchema, type DealOutcome } from "@/types/agents";

export const runtime = "nodejs";
export const maxDuration = 300; // long transcripts can take a few minutes

/** ~2 MB of text: many hours of speech, and well inside Claude's context window. */
const MAX_TRANSCRIPT_CHARS = 2_000_000;

const RecapRequestSchema = z.object({
  meetingId: z.string().refine(isValidMeetingId, "Invalid meetingId"),
  setup: z.record(z.string(), z.unknown()),
  fullTranscript: z.string().max(MAX_TRANSCRIPT_CHARS).optional().default(""),
  strategy: z.record(z.string(), z.unknown()),
  commitments: z.array(z.record(z.string(), z.unknown())).max(500).optional().default([]),
  /** The meeting's date (YYYY-MM-DD) in the user's time zone, for turning "Friday" into a date. */
  meetingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** The live deal sheet and concession log as they stood when the meeting ended. */
  dealSheet: z.array(DealTermSchema).max(100).optional().default([]),
  concessions: z.array(ConcessionSchema).max(200).optional().default([]),
  /** The named people on their side, with their part in the deal and the coach's last read. */
  people: z.array(PersonReadSchema).max(20).optional().default([]),
});

const deletedResponse = () =>
  NextResponse.json({ error: "This meeting's data was deleted." }, { status: 410 });

/** The meeting's saved recap with its follow-ups as they stand now, so a refresh doesn't rerun Claude. */
export async function GET(req: NextRequest) {
  const meetingId = req.nextUrl.searchParams.get("meetingId");
  if (!isValidMeetingId(meetingId)) {
    return NextResponse.json({ error: "Invalid meetingId" }, { status: 400 });
  }
  try {
    const saved = readRecap(meetingId);
    if (!saved) return NextResponse.json({ error: "No saved recap for this meeting" }, { status: 404 });
    return NextResponse.json({ ...saved.recap, generatedAt: saved.generatedAt, followUps: readFollowUps(meetingId) });
  } catch (error) {
    console.error("[/api/recap] Failed to load the saved recap:", error);
    return NextResponse.json({ error: "Failed to load the saved recap" }, { status: 500 });
  }
}

/** Generates the recap (again, when asked to regenerate) and saves it. */
export async function POST(req: NextRequest) {
  try {
    const parsedBody = RecapRequestSchema.safeParse(await req.json().catch(() => null));
    if (!parsedBody.success) {
      return NextResponse.json({ error: "Missing or invalid fields", details: parsedBody.error.flatten() }, { status: 400 });
    }
    const { meetingId, fullTranscript, meetingDate } = parsedBody.data;
    const deal: DealOutcome = {
      dealSheet: parsedBody.data.dealSheet,
      concessions: parsedBody.data.concessions,
      people: parsedBody.data.people,
    };
    const setup = parsedBody.data.setup as unknown as MeetingSetup;
    const strategy = parsedBody.data.strategy as unknown as StrategyBrief;
    const commitments = parsedBody.data.commitments as unknown as Commitment[];

    if (!fullTranscript || fullTranscript.length < 10) {
      return NextResponse.json(
        { error: 'Transcript is empty or too short to generate a recap' },
        { status: 400 }
      );
    }

    if (isMeetingDeleted(meetingId)) return deletedResponse();

    const agent = new RecapAgent();
    const recap = await withMeeting(meetingId, () => agent.run(setup, fullTranscript, strategy, commitments, meetingDate, deal));
    // Deleted while Claude was working: write nothing back.
    if (isMeetingDeleted(meetingId)) return deletedResponse();

    try {
      recap.generatedAt = saveRecap(meetingId, recap).generatedAt;
    } catch (saveErr) {
      if (saveErr instanceof MeetingDeletedError) return deletedResponse();
      console.error("[/api/recap] Failed to save the recap (non-fatal):", saveErr);
    }

    // This enables future meetings with this same counterparty to retrieve history from this meeting via RAG — 
    // 'what did they say about budget in the last meeting?' becomes answerable.
    const ingestContent = `
MEETING RECAP WITH ${setup.counterpartyCompany}
Meeting Topic: ${setup.meetingTopic}

SUMMARY:
${recap.outcome}

WHAT WORKED:
${recap.whatWorked}

WHAT TO IMPROVE:
${recap.whatToImprove}

ACTION ITEMS:
${JSON.stringify(recap.actionItems, null, 2)}
${formatDealForRecap(deal)}
FULL TRANSCRIPT:
${fullTranscript}
    `.trim();

    try {
      // A fixed sourceId, so regenerating overwrites this meeting's recap chunks instead of adding more.
      await withMeeting(meetingId, () => ingestDocument(meetingId, ingestContent, {
        sourceId: "transcript",
        sourceType: "recap",
        sourceDate: new Date().toISOString()
      }, { replaceSource: true }));
    } catch (dbErr) {
      console.error("[/api/recap] Failed to ingest recap into ChromaDB (non-fatal):", dbErr);
    }

    // Saved so they can be ticked off and chased after the meeting (the Follow-ups page).
    try {
      const meetingName = [setup.meetingTopic, setup.counterpartyCompany].filter(Boolean).join(" with ") || "Meeting";
      recap.followUps = saveFollowUpsFromRecap(meetingId, meetingName, recap.actionItems);
    } catch (saveErr) {
      console.error("[/api/recap] Failed to save follow-ups (non-fatal):", saveErr);
    }

    return NextResponse.json(recap);
  } catch (error) {
    console.error("[/api/recap] Error:", error);
    if (error instanceof MeetingDeletedError) return deletedResponse();
    if (error instanceof UsageCapError) {
      return NextResponse.json({ error: error.message }, { status: 402 });
    }
    if (isRateLimitError(error)) {
      return NextResponse.json(
        { error: "Claude is rate limiting requests right now. Please wait a minute, then try again." },
        { status: 429 }
      );
    }
    
    return NextResponse.json({ error: "Failed to generate recap" }, { status: 500 });
  }
}
