/**
 * POST /api/rehearsal/reply
 *
 * Returns the AI counterparty's next line in a rehearsal. Send an empty
 * `messages` array to have the counterparty open the meeting.
 */

import { NextRequest, NextResponse } from "next/server";
import { SMART_MODEL, generateChatText, isRateLimitError, type ChatTurn } from "@/lib/llm";
import { buildCounterpartySystemPrompt, counterpartyOpeningCue } from "@/lib/prompts/rehearsal";
import { parseRehearsalRequest } from "@/lib/rehearsal/validate";
import { logger } from "@/lib/observability/logger";
import { UsageCapError, withMeeting } from "@/lib/observability/usage";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
  }

  const parsed = parseRehearsalRequest(body);
  if (typeof parsed === "string") {
    return NextResponse.json({ error: parsed }, { status: 400 });
  }
  const { meetingId, setup, strategy, research, difficulty, messages } = parsed;

  const last = messages[messages.length - 1];
  if (last && last.role !== "user") {
    return NextResponse.json({ error: "It is your turn to speak." }, { status: 400 });
  }

  // Claude plays the counterparty, so the counterparty's lines are the assistant turns.
  const turns: ChatTurn[] = [
    { role: "user", content: counterpartyOpeningCue(setup) },
    ...messages.map((m): ChatTurn => ({
      role: m.role === "counterparty" ? "assistant" : "user",
      content: m.content,
    })),
  ];

  try {
    const reply = await withMeeting(meetingId, () => generateChatText({
      model: SMART_MODEL,
      system: [
        {
          type: "text",
          text: buildCounterpartySystemPrompt(setup, strategy, research, difficulty),
          // The persona is identical on every turn of a rehearsal, so cache it.
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: turns,
      maxTokens: 1000,
      effort: "low",
      label: "Rehearsal counterparty",
    }));
    return NextResponse.json({ reply });
  } catch (error) {
    if (error instanceof UsageCapError) {
      return NextResponse.json({ error: error.message }, { status: 402 });
    }
    logger.error("rehearsal.reply_failed", { meetingId, error });
    if (isRateLimitError(error)) {
      return NextResponse.json(
        { error: "Claude is busy right now. Wait a few seconds and send again." },
        { status: 429 }
      );
    }
    return NextResponse.json({ error: "The counterparty could not reply. Try again." }, { status: 500 });
  }
}
