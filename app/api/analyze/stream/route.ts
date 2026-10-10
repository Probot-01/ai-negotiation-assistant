import { NextRequest } from "next/server";
import { isValidMeetingId } from "@/lib/security/meetingId";
import { subscribe, type LiveEvent } from "@/lib/agents/liveStream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Comment line that keeps proxies from closing an idle stream. */
const HEARTBEAT_MS = 15000;

/**
 * Server-sent events for one live meeting: each finished analysis is pushed here as soon as
 * Claude returns it. While a stream is open, POST /api/analyze answers immediately and leaves
 * the analysis to the server; if the stream drops, POST goes back to returning results itself.
 */
export async function GET(req: NextRequest) {
  const meetingId = new URL(req.url).searchParams.get("meetingId");
  if (!isValidMeetingId(meetingId)) {
    return new Response(JSON.stringify({ error: "Missing or invalid meetingId" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          cleanup();
        }
      };
      const send = (event: LiveEvent) => write(`event: ${event.type}\ndata: ${JSON.stringify(event.payload)}\n\n`);

      const unsubscribe = subscribe(meetingId, send);
      const heartbeat = setInterval(() => write(": ping\n\n"), HEARTBEAT_MS);
      cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
      };
      req.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });

      write(`event: ready\ndata: {}\n\n`);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
