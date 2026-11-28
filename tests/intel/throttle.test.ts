import { beforeEach, describe, expect, it } from "vitest";
import { MIN_LIVE_INTERVAL_MS, claimIntelSlot, resetIntelThrottle } from "@/lib/intel/throttle";

beforeEach(() => resetIntelThrottle());

describe("claimIntelSlot", () => {
  it("allows one read at a time per meeting", () => {
    const first = claimIntelSlot("m1", "live", 1000);
    expect(first.ok).toBe(true);
    expect(claimIntelSlot("m1", "final", 1001)).toEqual({ ok: false, busy: true });
    expect(claimIntelSlot("m2", "live", 1001).ok).toBe(true);
  });

  it("spaces live reads a minute apart, but not the final read", () => {
    const first = claimIntelSlot("m1", "live", 1000);
    if (first.ok) first.release(true);
    expect(claimIntelSlot("m1", "live", 1000 + 10_000)).toEqual({ ok: false, tooSoon: true, retryAfterMs: MIN_LIVE_INTERVAL_MS - 10_000 });
    const final = claimIntelSlot("m1", "final", 1000 + 10_000);
    expect(final.ok).toBe(true);
    if (final.ok) final.release(true);
    expect(claimIntelSlot("m1", "live", 1000 + MIN_LIVE_INTERVAL_MS).ok).toBe(true);
  });

  it("doesn't count a failed live read against the next one", () => {
    const first = claimIntelSlot("m1", "live", 1000);
    if (first.ok) first.release(false);
    expect(claimIntelSlot("m1", "live", 2000).ok).toBe(true);
  });
});
