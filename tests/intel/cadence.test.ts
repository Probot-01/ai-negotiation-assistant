import { describe, expect, it } from "vitest";
import { FIRST_READ_WORDS, NEW_WORDS_PER_READ, shouldAutoRead, type CadenceState } from "@/lib/intel/cadence";

const MIN = 60_000;
const base: CadenceState = {
  auto: true, listening: true, running: false, words: 0, wordsAtLastRead: 0, lastReadAt: 0, holdUntil: 0,
  now: 10 * MIN, intervalMs: 4 * MIN,
};

describe("shouldAutoRead", () => {
  it("waits for enough talk before the first read", () => {
    expect(shouldAutoRead({ ...base, words: FIRST_READ_WORDS - 1 })).toBe(false);
    expect(shouldAutoRead({ ...base, words: FIRST_READ_WORDS })).toBe(true);
  });

  it("needs both the interval and enough new words after that", () => {
    const after = { ...base, lastReadAt: base.now - 5 * MIN, wordsAtLastRead: 1000 };
    expect(shouldAutoRead({ ...after, words: 1000 + NEW_WORDS_PER_READ })).toBe(true);
    expect(shouldAutoRead({ ...after, words: 1000 + NEW_WORDS_PER_READ - 1 })).toBe(false);
    expect(shouldAutoRead({ ...after, lastReadAt: base.now - 3 * MIN, words: 5000 })).toBe(false);
  });

  it("never runs when off, not listening, busy, on hold or with a zero interval", () => {
    const ready = { ...base, words: 5000 };
    expect(shouldAutoRead({ ...ready, auto: false })).toBe(false);
    expect(shouldAutoRead({ ...ready, listening: false })).toBe(false);
    expect(shouldAutoRead({ ...ready, running: true })).toBe(false);
    expect(shouldAutoRead({ ...ready, holdUntil: base.now + 1 })).toBe(false);
    expect(shouldAutoRead({ ...ready, intervalMs: 0 })).toBe(false);
  });
});
