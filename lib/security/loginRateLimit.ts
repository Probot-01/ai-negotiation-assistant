/**
 * Slows down password guessing: after MAX_FAILURES wrong passwords from one client within
 * WINDOW_MS, further attempts are refused until the window passes. In memory, so it resets
 * on restart and is per server instance, which is enough for a single-user app.
 */
export const MAX_FAILURES = 10;
export const WINDOW_MS = 15 * 60 * 1000;

const failures = new Map<string, number[]>();

function recent(key: string, now: number): number[] {
  const list = (failures.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length) failures.set(key, list);
  else failures.delete(key);
  return list;
}

/** Milliseconds until this client may try again, or 0 if it may try now. */
export function loginRetryAfterMs(key: string, now: number = Date.now()): number {
  const list = recent(key, now);
  if (list.length < MAX_FAILURES) return 0;
  return list[list.length - MAX_FAILURES] + WINDOW_MS - now;
}

export function recordLoginFailure(key: string, now: number = Date.now()): void {
  failures.set(key, [...recent(key, now), now]);
}

export function clearLoginFailures(key: string): void {
  failures.delete(key);
}

/** Best-effort client identity: the first X-Forwarded-For hop when behind a proxy, else one shared bucket. */
export function clientKey(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "local";
}
