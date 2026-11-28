import { describe, expect, it } from "vitest";
import { DEFAULT_DEEPGRAM_USD_PER_MINUTE, deepgramUsdPerMinute, formatUsd, meetingCost, transcriptionCostUsd } from "@/lib/live/cost";

describe("meeting cost", () => {
  it("prices Deepgram per channel-minute", () => {
    // 30 minutes of two-channel audio = 60 channel-minutes.
    expect(transcriptionCostUsd(30 * 60 * 2, 0.01)).toBeCloseTo(0.6);
    expect(transcriptionCostUsd(-5, 0.01)).toBe(0);
    expect(transcriptionCostUsd(NaN, 0.01)).toBe(0);
  });

  it("reads the Deepgram price from the environment, falling back to the default", () => {
    expect(deepgramUsdPerMinute(undefined)).toBe(DEFAULT_DEEPGRAM_USD_PER_MINUTE);
    expect(deepgramUsdPerMinute("")).toBe(DEFAULT_DEEPGRAM_USD_PER_MINUTE);
    expect(deepgramUsdPerMinute("abc")).toBe(DEFAULT_DEEPGRAM_USD_PER_MINUTE);
    expect(deepgramUsdPerMinute("-1")).toBe(DEFAULT_DEEPGRAM_USD_PER_MINUTE);
    expect(deepgramUsdPerMinute("0.0043")).toBe(0.0043);
    expect(deepgramUsdPerMinute("0")).toBe(0);
  });

  it("adds Claude and transcription, and reports the share of the Claude cap", () => {
    const cost = meetingCost(0.5, 600, 2, 0.01);
    expect(cost.claudeUsd).toBe(0.5);
    expect(cost.transcriptionUsd).toBeCloseTo(0.1);
    expect(cost.totalUsd).toBeCloseTo(0.6);
    expect(cost.capUsed).toBe(0.25);
    expect(meetingCost(5, 0, 2, 0.01).capUsed).toBe(1);
    expect(meetingCost(0.5, 0, null, 0.01).capUsed).toBeNull();
  });

  it("formats small and normal amounts", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(0.0042)).toBe("$0.004");
    expect(formatUsd(0.0002)).toBe("<$0.001");
    expect(formatUsd(0.126)).toBe("$0.13");
    expect(formatUsd(NaN)).toBe("$0.00");
  });
});
