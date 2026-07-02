import { NextRequest } from "next/server";
import { Orchestrator } from "@/lib/agents/orchestrator";
import { MeetingSetupSchema, type MeetingSetup } from "@/types/meeting";

export const runtime = "nodejs";
export const maxDuration = 120; // Allow 2 minutes for full pipeline

console.log('[API/research] Module loaded');

export async function POST(req: NextRequest) {
  console.log('[API/research] Route hit');
  try {
    const rawBody = await req.json();
    console.log('RAW BODY RECEIVED:', JSON.stringify(rawBody, null, 2));

    const { meetingId, setup: unvalidatedSetup } = rawBody;
    if (!meetingId) {
      return Response.json({ error: "Missing meetingId payload" }, { status: 400 });
    }

    const result = MeetingSetupSchema.safeParse(unvalidatedSetup);
    if (!result.success) {
      console.error('Validation failed:', result.error.flatten());
      return Response.json({ error: 'Invalid input', details: result.error.flatten() }, { status: 400 });
    }

    const setup = result.data;
    console.log('[API/research] Body parsed, calling orchestrator for:', setup.counterpartyCompany);

    const encoder = new TextEncoder();
    const orchestrator = new Orchestrator();

    const stream = new ReadableStream({
      async start(controller) {
        let closed = false;

        const onProgress = (stage: string, message?: string, data?: unknown) => {
          if (closed) {
            console.warn('[API/research] onProgress called after close, stage:', stage);
            return;
          }
          const payload = JSON.stringify({ stage, message, data });
          console.log('[API/research] SSE sent:', stage);
          // SSE format requires data: prefix and double newline
          controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
        };

        try {
          await orchestrator.prepareMeetingBrief(setup, meetingId, onProgress);
          console.log('[API/research] orchestrator.prepareMeetingBrief completed');
          closed = true;
          controller.close();
        } catch (error) {
          const err = error instanceof Error ? error : new Error(String(error));
          console.error('[API/research] Stream error caught:', err.message);
          console.error('[API/research] Stack:', err.stack);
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
