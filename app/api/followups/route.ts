import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listAllFollowUps, setFollowUpStatus } from "@/lib/followups/store";
import { isValidMeetingId } from "@/lib/security/meetingId";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every meeting's follow-ups: open ones first, soonest due first. */
export async function GET() {
  try {
    return NextResponse.json({ followUps: listAllFollowUps() });
  } catch (error) {
    console.error("[/api/followups] Error:", error);
    return NextResponse.json({ error: "Could not load follow-ups" }, { status: 500 });
  }
}

const UpdateSchema = z.object({
  meetingId: z.string().refine(isValidMeetingId, "Invalid meetingId"),
  id: z.string().min(1).max(100),
  status: z.enum(["open", "done"]),
});

/** Ticks a follow-up off, or reopens it. */
export async function PATCH(req: NextRequest) {
  const parsed = UpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", details: parsed.error.flatten() }, { status: 400 });
  }
  try {
    const { meetingId, id, status } = parsed.data;
    const followUp = setFollowUpStatus(meetingId, id, status);
    if (!followUp) return NextResponse.json({ error: "No such follow-up" }, { status: 404 });
    return NextResponse.json({ followUp });
  } catch (error) {
    console.error("[/api/followups] Error:", error);
    return NextResponse.json({ error: "Could not update the follow-up" }, { status: 500 });
  }
}
