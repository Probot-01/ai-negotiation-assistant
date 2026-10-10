/**
 * POST /api/rehearsal/feedback
 *
 * Grades a finished rehearsal against the user's goal, walk-away point and plan.
 */

import { NextRequest, NextResponse } from "next/server";
import { SMART_MODEL, generateJson, isRateLimitError, type JsonSchema } from "@/lib/llm";
import { REHEARSAL_FEEDBACK_SYSTEM, buildFeedbackPrompt } from "@/lib/prompts/rehearsal";
import { parseRehearsalRequest } from "@/lib/rehearsal/validate";
import { logger } from "@/lib/observability/logger";
import { UsageCapError, withMeeting } from "@/lib/observability/usage";
import type { RehearsalFeedback } from "@/types/rehearsal";

export const runtime = "nodejs";
export const maxDuration = 120;

const MOMENT_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    turn: { type: "integer", description: "Transcript turn number, 1-based." },
    whatYouSaid: { type: "string", description: "Short quote or paraphrase of the trainee's line." },
    assessment: { type: "string", description: "Why it helped or hurt, in one or two sentences." },
    betterLine: {
      type: "string",
      description: "A stronger line to say instead. Empty string for strengths.",
    },
  },
  required: ["turn", "whatYouSaid", "assessment", "betterLine"],
  additionalProperties: false,
};

const FEEDBACK_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    score: { type: "integer", description: "Overall performance from 1 (poor) to 10 (excellent)." },
    summary: { type: "string", description: "Two or three sentences on how the run went." },
    goalProgress: { type: "string", description: "How close the trainee got to their goal." },
    walkAwayHeld: {
      type: "boolean",
      description: "False if the trainee agreed to, or signalled they would accept, terms past their walk-away point.",
    },
    walkAwayNote: { type: "string", description: "One sentence explaining the walk-away verdict." },
    strengths: { type: "array", items: MOMENT_SCHEMA, description: "Up to 3 strong moments." },
    improvements: { type: "array", items: MOMENT_SCHEMA, description: "Up to 4 moments to improve, most costly first." },
    concessions: {
      type: "array",
      items: { type: "string" },
      description: "Each concession the trainee made and whether they got anything in return.",
    },
    nextTime: {
      type: "array",
      items: { type: "string" },
      description: "Up to 4 specific things to try in the next run or the real meeting.",
    },
  },
  required: [
    "score",
    "summary",
    "goalProgress",
    "walkAwayHeld",
    "walkAwayNote",
    "strengths",
    "improvements",
    "concessions",
    "nextTime",
  ],
  additionalProperties: false,
};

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
  const { meetingId, setup, strategy, difficulty, messages } = parsed;

  if (messages.filter((m) => m.role === "user").length < 2) {
    return NextResponse.json(
      { error: "Say a few things first. Feedback needs at least two of your turns." },
      { status: 400 }
    );
  }

  try {
    const feedback = await withMeeting(meetingId, () => generateJson<RehearsalFeedback>({
      model: SMART_MODEL,
      system: REHEARSAL_FEEDBACK_SYSTEM,
      prompt: buildFeedbackPrompt(setup, strategy, messages, difficulty),
      schema: FEEDBACK_SCHEMA,
      maxTokens: 8000,
      effort: "medium",
      label: "Rehearsal feedback",
    }));
    feedback.score = Math.min(10, Math.max(1, Math.round(feedback.score)));
    return NextResponse.json({ feedback });
  } catch (error) {
    if (error instanceof UsageCapError) {
      return NextResponse.json({ error: error.message }, { status: 402 });
    }
    logger.error("rehearsal.feedback_failed", { meetingId, error });
    if (isRateLimitError(error)) {
      return NextResponse.json(
        { error: "Claude is busy right now. Wait a few seconds and try again." },
        { status: 429 }
      );
    }
    return NextResponse.json({ error: "Feedback could not be generated. Try again." }, { status: 500 });
  }
}
