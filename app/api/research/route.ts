import { NextRequest } from "next/server";
import { Orchestrator } from "@/lib/agents/orchestrator";
import { MeetingSetupSchema } from "@/types/meeting";
import { withMeeting } from "@/lib/observability/usage";

export const runtime = "nodejs";
export const maxDuration = 120; // Allow 2 minutes for full pipeline

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.json();

    const { meetingId, setup: unvalidatedSetup } = rawBody;
    if (!meetingId) {
      return Response.json({ error: "Missing meetingId payload" }, { status: 400 });
    }

    const result = MeetingSetupSchema.safeParse(unvalidatedSetup);
    if (!result.success) {
      console.error('[API/research] Validation failed:', result.error.flatten());
      return Response.json({ error: 'Invalid input', details: result.error.flatten() }, { status: 400 });
    }

    const setup = result.data;

    const encoder = new TextEncoder();
    const orchestrator = new Orchestrator();

    const stream = new ReadableStream({
      async start(controller) {
        let closed = false;

        const onProgress = (stage: string, message?: string, data?: unknown) => {
          if (closed) return;
          const payload = JSON.stringify({ stage, message, data });
          // SSE format requires data: prefix and double newline
          controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
        };

        try {
          // Every research and brief call counts toward this meeting's cost total.
          await withMeeting(meetingId, () => orchestrator.prepareMeetingBrief(setup, meetingId, onProgress));
          closed = true;
          controller.close();
        } catch (error) {
          const err = error instanceof Error ? error : new Error(String(error));
          console.error('[API/research] Stream error:', err.message);
          if (!closed) {
            onProgress("error", err.message);
            closed = true;
            controller.close();
          }
        }
      }
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
      },
    });
  } catch (error) {
    console.error("[/api/research] Request parsing error:", error);
    return new Response(
      JSON.stringify({ error: "Failed to parse request" }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }
}
