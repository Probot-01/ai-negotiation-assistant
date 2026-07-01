import { NextRequest } from "next/server";
import { Orchestrator } from "@/lib/agents/orchestrator";
import type { MeetingSetup } from "@/types/meeting";

export const runtime = "nodejs";
export const maxDuration = 120; // Allow 2 minutes for full pipeline

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const meetingId = body.meetingId;
    const setup = body.setup as MeetingSetup;

    if (!meetingId || !setup) {
      return new Response(
        JSON.stringify({ error: "Missing meetingId or setup payload" }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    const encoder = new TextEncoder();
    const orchestrator = new Orchestrator();

    const stream = new ReadableStream({
      async start(controller) {
        const onProgress = (stage: string, message?: string, data?: unknown) => {
          const payload = JSON.stringify({ stage, message, data });
          // SSE format requires data: prefix and double newline
          controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
        };

        try {
          await orchestrator.prepareMeetingBrief(setup, meetingId, onProgress);
          controller.close();
        } catch (error) {
          const errMessage = orchestrator.explainFailure(error instanceof Error ? error : new Error(String(error)));
          onProgress("error", errMessage);
          controller.close();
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
