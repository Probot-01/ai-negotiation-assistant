/**
 * GET /api/usage?meetingId=…
 *
 * Claude tokens and estimated cost spent on one meeting since the server started.
 */

import { NextRequest, NextResponse } from "next/server";
import { isValidMeetingId } from "@/lib/security/meetingId";
import { getMeetingUsage } from "@/lib/observability/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const meetingId = req.nextUrl.searchParams.get("meetingId");
  if (!isValidMeetingId(meetingId)) {
    return NextResponse.json({ error: "Invalid meetingId" }, { status: 400 });
  }
  const capRaw = Number(process.env.MEETING_COST_CAP_USD);
  return NextResponse.json({
    meetingId,
    ...getMeetingUsage(meetingId),
    capUsd: Number.isFinite(capRaw) && capRaw > 0 ? capRaw : null,
  });
}
