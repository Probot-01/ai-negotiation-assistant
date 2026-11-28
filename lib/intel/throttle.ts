/**
 * lib/intel/throttle.ts
 *
 * Keeps deep reads affordable whatever the browser asks: one at a time per meeting, and
 * live reads at least a minute apart. In memory, like the live coach's sessions.
 */

/** Least transcript worth a read; less than this is small talk. */
export const MIN_INTEL_WORDS = 40;
/** Two live reads of one meeting are at least this far apart. */
export const MIN_LIVE_INTERVAL_MS = 60_000;

const inFlight = new Set<string>();
const lastLiveAt = new Map<string, number>();

export type IntelSlot =
  | { ok: true; release: (succeeded: boolean) => void }
  | { ok: false; busy: true }
  | { ok: false; tooSoon: true; retryAfterMs: number };

/** Claims the meeting's slot for one read. Call release when the read ends. */
export function claimIntelSlot(meetingId: string, mode: "live" | "final", now: number = Date.now()): IntelSlot {
  if (inFlight.has(meetingId)) return { ok: false, busy: true };
  const sinceLast = now - (lastLiveAt.get(meetingId) ?? -Infinity);
  if (mode === "live" && sinceLast < MIN_LIVE_INTERVAL_MS) {
    return { ok: false, tooSoon: true, retryAfterMs: MIN_LIVE_INTERVAL_MS - sinceLast };
  }
  inFlight.add(meetingId);
  const previous = lastLiveAt.get(meetingId);
  if (mode === "live") lastLiveAt.set(meetingId, now);
  return {
    ok: true,
    release(succeeded) {
      inFlight.delete(meetingId);
      // A failed read shouldn't hold off the next one for a minute.
      if (!succeeded && mode === "live") {
        if (previous === undefined) lastLiveAt.delete(meetingId);
        else lastLiveAt.set(meetingId, previous);
      }
    },
  };
}

/** For tests. */
export function resetIntelThrottle() {
  inFlight.clear();
  lastLiveAt.clear();
}
