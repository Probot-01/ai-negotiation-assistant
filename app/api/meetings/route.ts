import { NextResponse } from "next/server";
import { getAllOutcomes } from "@/lib/db/outcomeStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export interface PastMeetingSummary {
  meetingId: string;
  counterpartyCompany: string;
  meetingTopic: string;
  userGoal: string;
  achievedGoal: string;
  finalOutcome: string;
  timestamp: string;
}

/**
 * Past meetings, newest first. Built from the outcomes users log after a recap,
 * which is the only per-meeting record kept on the server today.
 * Returns summaries only: no transcript, strategy or recap body.
 */
export async function GET() {
  try {
    const meetings: PastMeetingSummary[] = getAllOutcomes()
      .map((o) => ({
        meetingId: o.meetingId,
        counterpartyCompany: o.setup?.counterpartyCompany ?? "",
        meetingTopic: o.setup?.meetingTopic ?? "",
        userGoal: o.setup?.userGoal ?? "",
        achievedGoal: o.achievedGoal ?? "",
        finalOutcome: o.finalOutcome ?? "",
        timestamp: o.timestamp ?? "",
      }))
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return NextResponse.json({ meetings });
  } catch (error) {
    console.error("[/api/meetings] Error:", error);
    return NextResponse.json({ error: "Could not load past meetings" }, { status: 500 });
  }
}
