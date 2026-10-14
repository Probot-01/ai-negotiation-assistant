import { NextRequest, NextResponse } from "next/server";
import { isValidMeetingId } from "@/lib/security/meetingId";
import { isConsentMethod } from "@/lib/privacy/consent";
import { appendConsentRecord, readConsentLog } from "@/lib/privacy/consentLog";

export const runtime = "nodejs";

const MAX_ANNOUNCEMENT_LENGTH = 2000;

/** Records that the user confirmed every participant agreed to transcription. */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const meetingId = body?.meetingId;
    const method = body?.method;
    const announcement = body?.announcement;

    if (!isValidMeetingId(meetingId)) {
      return NextResponse.json({ error: "Missing or invalid meetingId" }, { status: 400 });
    }
    if (!isConsentMethod(method)) {
      return NextResponse.json({ error: "method must be spoken, chat or both" }, { status: 400 });
    }
    if (typeof announcement !== "string" || !announcement.trim() || announcement.length > MAX_ANNOUNCEMENT_LENGTH) {
      return NextResponse.json({ error: "Missing or invalid announcement" }, { status: 400 });
    }

    const record = { meetingId, method, announcement: announcement.trim(), confirmedAt: new Date().toISOString() };
    appendConsentRecord(record);
    return NextResponse.json({ success: true, record });
  } catch (error) {
    console.error("[/api/consent] Error:", error);
    return NextResponse.json({ error: "Failed to record consent" }, { status: 500 });
  }
}

/**
 * The consent log for one meeting, for the user's own records. `consented` tells the live page
 * that consent was already confirmed, so it isn't asked again after a refresh.
 */
export async function GET(req: NextRequest) {
  const meetingId = new URL(req.url).searchParams.get("meetingId");
  if (!isValidMeetingId(meetingId)) {
    return NextResponse.json({ error: "Missing or invalid meetingId" }, { status: 400 });
  }
  const records = readConsentLog(meetingId);
  return NextResponse.json({ consented: records.length > 0, records });
}
