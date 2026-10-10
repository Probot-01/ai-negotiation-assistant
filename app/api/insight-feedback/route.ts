import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isValidMeetingId } from "@/lib/security/meetingId";
import { recordInsightFeedback } from "@/lib/agents/insightFeedback";

export const runtime = "nodejs";

const FeedbackSchema = z.object({
  meetingId: z.string().refine(isValidMeetingId, "Invalid meetingId"),
  insightId: z.string().min(1).max(100),
  text: z.string().min(1).max(1000),
  type: z.string().max(40),
  vote: z.enum(["up", "down"]).nullable(),
});

/** Thumbs up or down on a live coaching tip (vote null clears it). */
export async function POST(req: NextRequest) {
  try {
    const parsed = FeedbackSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }
    const { meetingId, ...entry } = parsed.data;
    const all = recordInsightFeedback(meetingId, entry);
    return NextResponse.json({ success: true, count: all.length });
  } catch (error) {
    console.error("[/api/insight-feedback] Error:", error);
    return NextResponse.json({ error: "Failed to save feedback" }, { status: 500 });
  }
}
