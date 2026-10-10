/**
 * lib/agents/liveStream.ts
 *
 * In-process pub/sub between the analyze route and the browsers listening on
 * /api/analyze/stream. Like the live sessions, it only works within one server process.
 */

export interface LiveEvent {
  type: "analysis" | "analysis-error";
  payload: unknown;
}

type Listener = (event: LiveEvent) => void;

const listeners = new Map<string, Set<Listener>>();

/** Starts delivering a meeting's events to `listener`. Returns the unsubscribe function. */
export function subscribe(meetingId: string, listener: Listener): () => void {
  let set = listeners.get(meetingId);
  if (!set) listeners.set(meetingId, (set = new Set()));
  set.add(listener);
  return () => {
    set!.delete(listener);
    if (set!.size === 0 && listeners.get(meetingId) === set) listeners.delete(meetingId);
  };
}

export function hasSubscribers(meetingId: string): boolean {
  return (listeners.get(meetingId)?.size ?? 0) > 0;
}

/** Sends an event to every open stream for the meeting. Returns how many received it. */
export function publish(meetingId: string, event: LiveEvent): number {
  let delivered = 0;
  listeners.get(meetingId)?.forEach(listener => {
    try {
      listener(event);
      delivered++;
    } catch (err) {
      console.warn("[liveStream] Listener failed:", err);
    }
  });
  return delivered;
}
