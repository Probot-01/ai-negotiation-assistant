import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  UsageCapError,
  assertWithinBudget,
  currentMeetingId,
  deleteMeetingUsage,
  estimateCost,
  getMeetingUsage,
  recordUsage,
  resetUsage,
  usageFilePath,
  withMeeting,
} from "@/lib/observability/usage";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-test-"));
  vi.stubEnv("USAGE_DATA_DIR", dir);
  resetUsage();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("estimateCost", () => {
  it("prices Sonnet 5.5 input, output and cache tokens", () => {
    const cost = estimateCost("claude-sonnet-5-5", {
      input_tokens: 1_000_000,
      output_tokens: 100_000,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 1_000_000,
    });
    // $2 input + $1 output + $0.20 cache reads
    expect(cost).toBeCloseTo(3.2, 6);
  });

  it("uses Haiku 5.5's long-context rates above 100K prompt tokens", () => {
    expect(estimateCost("claude-haiku-5-5", { input_tokens: 100_000, output_tokens: 0 })).toBeCloseTo(0.01, 6);
    expect(estimateCost("claude-haiku-5-5", { input_tokens: 200_000, output_tokens: 0 })).toBeCloseTo(0.1, 6);
  });

  it("returns null for unknown models and 0 when usage is missing", () => {
    expect(estimateCost("some-other-model", { input_tokens: 10 })).toBeNull();
    expect(estimateCost("claude-sonnet-5-5", undefined)).toBe(0);
  });
});

describe("per-meeting totals", () => {
  it("attributes calls inside withMeeting, including across awaits", async () => {
    await withMeeting("m-1", async () => {
      await Promise.resolve();
      expect(currentMeetingId()).toBe("m-1");
      recordUsage({ label: "Recap", model: "claude-sonnet-5-5", usage: { input_tokens: 1000, output_tokens: 500 }, durationMs: 5 });
      recordUsage({ label: "Recap", model: "claude-sonnet-5-5", usage: { input_tokens: 1000, output_tokens: 500 }, durationMs: 5 });
    });
    const t = getMeetingUsage("m-1");
    expect(t.calls).toBe(2);
    expect(t.inputTokens).toBe(2000);
    expect(t.outputTokens).toBe(1000);
    expect(t.costUsd).toBeCloseTo(0.014, 6);
    expect(t.byLabel.Recap).toBeCloseTo(0.014, 6);
  });

  it("logs but does not total calls made outside a meeting", () => {
    recordUsage({ label: "Query", model: "claude-haiku-5-5", usage: { input_tokens: 10 }, durationMs: 1 });
    expect(currentMeetingId()).toBeUndefined();
    expect(console.log).toHaveBeenCalled();
    expect(getMeetingUsage("anything").calls).toBe(0);
  });

  it("keeps meetings separate", () => {
    withMeeting("a", () => recordUsage({ label: "x", model: "claude-haiku-5-5", usage: { input_tokens: 10 }, durationMs: 1 }));
    expect(getMeetingUsage("b").calls).toBe(0);
    expect(getMeetingUsage("a").calls).toBe(1);
  });
});

describe("spending cap", () => {
  it("does nothing when MEETING_COST_CAP_USD is unset", () => {
    withMeeting("m", () => {
      recordUsage({ label: "x", model: "claude-sonnet-5-5", usage: { output_tokens: 10_000_000 }, durationMs: 1 });
      expect(() => assertWithinBudget("x")).not.toThrow();
    });
  });

  it("refuses further calls once a meeting has spent its cap", () => {
    vi.stubEnv("MEETING_COST_CAP_USD", "0.05");
    withMeeting("m", () => {
      expect(() => assertWithinBudget("x")).not.toThrow();
      recordUsage({ label: "x", model: "claude-sonnet-5-5", usage: { output_tokens: 5_000 }, durationMs: 1 });
      expect(() => assertWithinBudget("x")).toThrow(UsageCapError);
    });
    // Other meetings and untagged calls are unaffected.
    withMeeting("other", () => expect(() => assertWithinBudget("x")).not.toThrow());
    expect(() => assertWithinBudget("x")).not.toThrow();
  });
});

describe("persistence", () => {
  const call = { label: "Recap", model: "claude-sonnet-5-5", usage: { input_tokens: 1000, output_tokens: 500 }, durationMs: 5 };

  it("saves totals to disk and reloads them after a restart", () => {
    withMeeting("persist-1", () => recordUsage(call));
    const file = usageFilePath("persist-1");
    expect(JSON.parse(fs.readFileSync(file, "utf-8")).calls).toBe(1);

    resetUsage(); // simulate a server restart: memory is empty, the file remains
    expect(getMeetingUsage("persist-1").calls).toBe(1);

    withMeeting("persist-1", () => recordUsage(call));
    expect(getMeetingUsage("persist-1").calls).toBe(2);
    expect(JSON.parse(fs.readFileSync(file, "utf-8")).costUsd).toBeCloseTo(0.014, 6);
  });

  it("counts reloaded spending toward the cap", () => {
    vi.stubEnv("MEETING_COST_CAP_USD", "0.005");
    withMeeting("persist-2", () => recordUsage(call));
    resetUsage();
    withMeeting("persist-2", () => expect(() => assertWithinBudget("x")).toThrow(UsageCapError));
  });

  it("ignores a corrupt file instead of crashing", () => {
    fs.writeFileSync(usageFilePath("corrupt"), "{not json");
    expect(getMeetingUsage("corrupt").calls).toBe(0);
    withMeeting("corrupt", () => recordUsage(call));
    expect(getMeetingUsage("corrupt").calls).toBe(1);
  });

  it("deleteMeetingUsage removes the file and the in-memory totals", () => {
    withMeeting("gone", () => recordUsage(call));
    expect(deleteMeetingUsage("gone")).toBe(true);
    expect(fs.existsSync(usageFilePath("gone"))).toBe(false);
    expect(getMeetingUsage("gone").calls).toBe(0);
    expect(deleteMeetingUsage("gone")).toBe(false);
  });

  it("rejects meeting ids that could escape the data folder", () => {
    expect(() => usageFilePath("../../etc/passwd")).toThrow();
  });

  it("writes under data/usage when USAGE_DATA_DIR is not set", () => {
    vi.stubEnv("USAGE_DATA_DIR", "");
    expect(usageFilePath("abc")).toBe(path.resolve(process.cwd(), "data", "usage", "abc.json"));
  });
});
