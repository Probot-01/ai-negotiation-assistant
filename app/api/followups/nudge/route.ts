import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { FAST_MODEL, generateText, isRateLimitError } from "@/lib/llm";
import { findFollowUp } from "@/lib/followups/store";
import { isValidMeetingId } from "@/lib/security/meetingId";
import { UsageCapError, withMeeting } from "@/lib/observability/usage";
import { UNTRUSTED_DATA_RULES, fenceUntrusted } from "@/lib/prompts/untrusted";

export const runtime = "nodejs";

const NudgeSchema = z.object({
  meetingId: z.string().refine(isValidMeetingId, "Invalid meetingId"),
  id: z.string().min(1).max(100),
  /** The user's local date (YYYY-MM-DD), to say whether the item is overdue. */
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const SYSTEM = `You write short, friendly follow-up emails for a business negotiator chasing something the other side agreed to do in a meeting. Plain text only: a subject line starting "Subject: ", a blank line, then a body of at most 120 words. Polite and specific, never pushy or guilt-tripping; mention the meeting and what was agreed, ask for an update or a new date, and make replying easy. Sign off with "[Your name]". Do not invent facts, names, numbers or dates that are not given.

${UNTRUSTED_DATA_RULES}`;

/** Drafts a reminder email for something the other side owes us. Nothing is sent. */
export async function POST(req: NextRequest) {
  const parsed = NudgeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", details: parsed.error.flatten() }, { status: 400 });
  }
  const { meetingId, id } = parsed.data;
  const today = parsed.data.today ?? new Date().toISOString().slice(0, 10);

  try {
    const item = findFollowUp(meetingId, id);
    if (!item) return NextResponse.json({ error: "No such follow-up" }, { status: 404 });
    if (item.side !== "them") {
      return NextResponse.json({ error: "Nudges are for things the other side owes you." }, { status: 400 });
    }

    const timing = !item.dueDate
      ? "No date was agreed."
      : item.dueDate < today
        ? `It was due on ${item.dueDate} and today is ${today}, so it is overdue.`
        : `It is due on ${item.dueDate}; today is ${today}.`;
    // The task and owner come from the meeting recap, i.e. partly from the other side's words.
    const prompt = `Meeting: ${item.meetingName}
What they agreed to do, and who:
${fenceUntrusted(`${item.task}\nOwner: ${item.owner || "their side"}`, { source: "meeting recap" })}
${timing}

Write the follow-up email.`;

    const draft = await withMeeting(meetingId, () =>
      generateText({ label: "FollowUpNudge", model: FAST_MODEL, system: SYSTEM, prompt, maxTokens: 600 })
    );
    return NextResponse.json({ draft });
  } catch (error) {
    console.error("[/api/followups/nudge] Error:", error);
    if (error instanceof UsageCapError) return NextResponse.json({ error: error.message }, { status: 402 });
    if (isRateLimitError(error)) {
      return NextResponse.json({ error: "Claude is busy right now. Try again in a minute." }, { status: 429 });
    }
    return NextResponse.json({ error: "Could not draft the reminder" }, { status: 500 });
  }
}
