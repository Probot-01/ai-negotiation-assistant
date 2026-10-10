import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.fn();

vi.mock("@anthropic-ai/sdk", () => {
  class RateLimitError extends Error {}
  class Anthropic {
    static RateLimitError = RateLimitError;
    messages = { create };
  }
  return { default: Anthropic };
});

function reply(text: string, usage?: Record<string, number>) {
  return { stop_reason: "end_turn", content: [{ type: "text", text }], usage };
}

beforeEach(() => {
  create.mockReset();
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("USAGE_DATA_DIR", fs.mkdtempSync(path.join(os.tmpdir(), "llm-usage-")));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

async function load() {
  vi.resetModules();
  const llm = await import("@/lib/llm");
  const usage = await import("@/lib/observability/usage");
  return { llm, usage };
}

describe("lib/llm usage tracking", () => {
  it("records tokens and cost for every call against the current meeting", async () => {
    const { llm, usage } = await load();
    create.mockResolvedValueOnce(reply("hi", { input_tokens: 1000, output_tokens: 200 }));
    create.mockResolvedValueOnce(reply('{"ok":true}', { input_tokens: 500, output_tokens: 100, cache_read_input_tokens: 2000 }));

    await usage.withMeeting("meet-1", async () => {
      await llm.generateText({ model: llm.FAST_MODEL, prompt: "x", label: "Query" });
      await llm.generateJson({ model: llm.SMART_MODEL, prompt: "x", schema: {}, label: "Recap" });
    });

    const t = usage.getMeetingUsage("meet-1");
    expect(t.calls).toBe(2);
    expect(t.byLabel.Query).toBeCloseTo((1000 * 0.1 + 200 * 0.5) / 1e6, 9);
    expect(t.byLabel.Recap).toBeCloseTo((500 * 2 + 100 * 10 + 2000 * 0.2) / 1e6, 9);

    const logged = vi.mocked(console.log).mock.calls.map((c) => JSON.parse(c[0] as string));
    expect(logged.filter((l) => l.event === "llm.call").map((l) => l.label)).toEqual(["Query", "Recap"]);
  });

  it("still works when the response has no usage block", async () => {
    const { llm } = await load();
    create.mockResolvedValue(reply("ok"));
    await expect(llm.generateText({ model: llm.FAST_MODEL, prompt: "x" })).resolves.toBe("ok");
  });

  it("does not call Claude once the meeting is over its cap", async () => {
    vi.stubEnv("MEETING_COST_CAP_USD", "0.001");
    const { llm, usage } = await load();
    create.mockResolvedValue(reply("ok", { input_tokens: 0, output_tokens: 1000 }));

    await usage.withMeeting("capped", async () => {
      await llm.generateText({ model: llm.SMART_MODEL, prompt: "x" }); // $0.01, over the cap
      await expect(llm.generateText({ model: llm.SMART_MODEL, prompt: "x" })).rejects.toBeInstanceOf(usage.UsageCapError);
    });
    expect(create).toHaveBeenCalledTimes(1);
  });
});
