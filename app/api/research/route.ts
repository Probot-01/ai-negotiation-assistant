import { NextRequest } from "next/server";
import { Orchestrator, PipelineAbortedError } from "@/lib/agents/orchestrator";
import { MeetingSetupSchema } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";
import { withMeeting } from "@/lib/observability/usage";
import { isValidMeetingId } from "@/lib/security/meetingId";
import { RetryResearchSchema } from "@/lib/validation/schemas";

export const runtime = "nodejs";
export const maxDuration = 120; // Allow 2 minutes for full pipeline

/**
 * POST /api/research
 *
 * Body: { meetingId, setup, research? }. Streams the pipeline's progress as SSE
 * events and ends with a "complete" or "error" event. When `research` is given
 * (a retry after the strategy step failed) web research is skipped and only the
 * strategy brief is rebuilt from it.
 */
export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.json();

    const { meetingId, setup: unvalidatedSetup, research: unvalidatedResearch } = rawBody ?? {};
    if (!isValidMeetingId(meetingId)) {
      return Response.json({ error: "Missing or invalid meetingId" }, { status: 400 });
    }

    const result = MeetingSetupSchema.safeParse(unvalidatedSetup);
    if (!result.success) {
      console.error('[API/research] Validation failed:', result.error.flatten());
      return Response.json({ error: 'Invalid input', details: result.error.flatten() }, { status: 400 });
    }

    let research: ResearchSummary | undefined;
    if (unvalidatedResearch !== undefined && unvalidatedResearch !== null) {
      const parsedResearch = RetryResearchSchema.safeParse(unvalidatedResearch);
      if (!parsedResearch.success) {
        return Response.json({ error: 'Invalid research', details: parsedResearch.error.flatten() }, { status: 400 });
      }
      research = parsedResearch.data as ResearchSummary;
    }

    const setup = result.data;

    const encoder = new TextEncoder();
    const orchestrator = new Orchestrator();
    // Aborted when the browser disconnects, so the pipeline stops between stages.
    const abort = new AbortController();
    req.signal.addEventListener("abort", () => abort.abort());
    let closed = false;

    const stream = new ReadableStream({
      async start(controller) {
        const onProgress = (stage: string, message?: string, data?: unknown) => {
          if (closed) return;
          const payload = JSON.stringify({ stage, message, data });
          // SSE format requires data: prefix and double newline
          try {
            controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
          } catch {
            // The client went away between our check and the enqueue.
            closed = true;
          }
        };
        const close = () => {
          if (closed) return;
          closed = true;
          try {
            controller.close();
          } catch {
            // Already closed by a cancel.
          }
        };

        try {
          // Every research and brief call counts toward this meeting's cost total.
          await withMeeting(meetingId, () =>
            orchestrator.prepareMeetingBrief(setup, meetingId, onProgress, { research, signal: abort.signal })
          );
          close();
        } catch (error) {
          if (error instanceof PipelineAbortedError || abort.signal.aborted) {
            console.log(`[API/research] Client disconnected, stopped brief for ${meetingId}`);
            close();
            return;
          }
          const err = error instanceof Error ? error : new Error(String(error));
          console.error('[API/research] Stream error:', err.message);
          onProgress("error", err.message);
          close();
        }
      },
      cancel() {
        // The reader was cancelled (tab closed, navigation, fetch aborted).
        closed = true;
        abort.abort();
      },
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
