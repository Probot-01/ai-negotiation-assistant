import { NextRequest } from "next/server";
import { AnalyzeRequestSchema } from "@/types/agents";
import { ConversationState } from "@/lib/agents/conversationState";
import { buildCachedSystemPrompt } from "@/lib/agents/cachedContext";
import { MonitorAgent } from "@/lib/agents/monitorAgent";
import type { StrategyBrief } from "@/types/strategy";
import type { ResearchSummary } from "@/types/research";
import type { MeetingSetup } from "@/types/meeting";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Move to Redis for production multi-instance deployments — 
 * the in-memory Map doesn't survive server restarts and doesn't work with multiple server instances.
 */
interface SessionState {
  conversationState: ConversationState;
  cachedSystemPrompt: ReturnType<typeof buildCachedSystemPrompt>;
  lastCallTimestamp: number;
}
const sessionStore = new Map<string, SessionState>();

// Mock fetching context since we don't have a DB layer implemented yet.
async function fetchMeetingContext() {
  return {
    setup: { meetingTopic: "Default Topic", myCompany: "Us", counterpartyCompany: "Them" } as unknown as MeetingSetup,
    research: { summary: "Mock research", keyFindings: [] } as unknown as ResearchSummary,
    strategy: { openingPosition: "Mock strategy", redLines: [] } as unknown as StrategyBrief
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = AnalyzeRequestSchema.safeParse(body);

    if (!parsed.success) {
      return new Response(
        JSON.stringify({ error: "Invalid request", details: parsed.error.flatten() }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    const { meetingId, newTranscriptSegment, isFirstCall } = parsed.data;
    const now = Date.now();

    // This prevents runaway costs from a buggy frontend retry loop — 
    // at Claude's pricing, uncapped calls during a 90-minute meeting would be expensive.
    if (sessionStore.has(meetingId) && !isFirstCall) {
      const state = sessionStore.get(meetingId)!;
      if (now - state.lastCallTimestamp < 20000) {
        return new Response(
          JSON.stringify({ error: "Rate limit exceeded. Live monitor calls must be at least 20 seconds apart." }),
          { status: 429, headers: { "Content-Type": "application/json" } }
        );
      }
    }

    if (isFirstCall || !sessionStore.has(meetingId)) {
      const { setup, research, strategy } = await fetchMeetingContext();
      const conversationState = new ConversationState();
      const cachedSystemPrompt = buildCachedSystemPrompt(strategy, research, setup);
      
      sessionStore.set(meetingId, {
        conversationState,
        cachedSystemPrompt,
        lastCallTimestamp: 0
      });
    }

    const state = sessionStore.get(meetingId)!;
    state.lastCallTimestamp = now;

    // 2. Add the new segment
    state.conversationState.addTranscriptSegment(newTranscriptSegment.speaker, newTranscriptSegment.text);

    // 3. Compress if needed
    await state.conversationState.compress();

    // 5. Call MonitorAgent
    const monitor = new MonitorAgent();
    // Since we used tool_choice in MonitorAgent, it resolves fully before returning.
    // In a fully streaming setup, we'd use experimental_streamObject from the ai SDK instead.
    const insights = await monitor.analyze(state.conversationState, meetingId, state.cachedSystemPrompt);

    // 7. Return insights & commitments
    return new Response(
      JSON.stringify({ 
        insights, 
        commitments: state.conversationState.commitments 
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );

  } catch (error) {
    console.error("[/api/analyze] Error:", error);
    return new Response(
      JSON.stringify({ error: "Live monitor agent failed", message: String(error) }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
