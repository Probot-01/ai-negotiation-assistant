/**
 * lib/agents/liveSessionStore.ts
 *
 * In-memory state of each live meeting the analyze route is coaching.
 * Move to Redis for production multi-instance deployments: the Map doesn't survive server
 * restarts and isn't shared between instances. The client resends the meeting plan (and the
 * live state it kept) when it gets a 409, so a restart doesn't lose the deal sheet.
 */
import type { ConversationState } from "@/lib/agents/conversationState";
import type { buildCachedSystemPrompt } from "@/lib/agents/cachedContext";
import type { Concession, DealTerm, PersonRead, WalkAwayStatus } from "@/types/agents";
import type { LiveInsight } from "@/types/insight";
import type { WalkAwayLimit } from "@/lib/agents/walkAwayTripwire";

export interface LiveSession {
  conversationState: ConversationState;
  cachedSystemPrompt: ReturnType<typeof buildCachedSystemPrompt>;
  lastAnalysisAt: number;
  lastSeenAt: number;
  analysisInFlight: boolean;
  /** Segments stored since the last analysis started. */
  pendingSegments: number;
  walkAwayCondition: string;
  /** Money limit parsed from walkAwayCondition for the instant check; null when it can't be parsed. */
  walkAwayLimit: WalkAwayLimit | null;
  dealSheet: DealTerm[];
  walkAway: WalkAwayStatus | null;
  concessions: Concession[];
  /** The coach's latest read of each named person on their side. */
  people: PersonRead[];
  /** Texts of insights already returned, so the coach doesn't repeat itself. */
  recentInsights: string[];
  /** The user's thumbs up/down on tips so far, so the coach can adjust. */
  feedback: { text: string; vote: "up" | "down" }[];
  /** Pending server-scheduled analysis (streaming mode). */
  analysisTimer: ReturnType<typeof setTimeout> | null;
  /** Insights produced while no stream was open; returned by the next POST instead. */
  undeliveredInsights: LiveInsight[];
  /**
   * Goes up whenever the live state (deal sheet, walk-away, concessions, commitments) changes.
   * Streamed results and request responses travel separately, so the browser uses it to ignore
   * an older snapshot that arrives after a newer one.
   */
  version: number;
}

export const liveSessions = new Map<string, LiveSession>();

/** Drops a meeting's live state from memory (called when the meeting's data is deleted). */
export function clearLiveSession(meetingId: string): boolean {
  const session = liveSessions.get(meetingId);
  if (session?.analysisTimer) clearTimeout(session.analysisTimer);
  return liveSessions.delete(meetingId);
}
