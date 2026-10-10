import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.fn();
const constructorArgs: unknown[] = [];

vi.mock("@anthropic-ai/sdk", () => {
  class RateLimitError extends Error {}
  class Anthropic {
    static RateLimitError = RateLimitError;
    messages = { create };
    constructor(opts: unknown) {
      constructorArgs.push(opts);
    }
  }
  return { default: Anthropic };
});

type Llm = typeof import("@/lib/llm");

function message(text: string | string[], stop_reason = "end_turn") {
  const parts = Array.isArray(text) ? text : [text];
  return {
    stop_reason,
    content: parts.map((t) => ({ type: "text", text: t })),
  };
}

async function loadLlm(): Promise<Llm> {
  vi.resetModules();
  return import("@/lib/llm");
}

beforeEach(() => {
  create.mockReset();
  constructorArgs.length = 0;
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
});

describe("getClaude", () => {
  it("throws a clear error when ANTHROPIC_API_KEY is missing", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const llm = await loadLlm();
    expect(() => llm.getClaude()).toThrow(/ANTHROPIC_API_KEY is not set/);
  });

  it("creates one client with retries and reuses it", async () => {
    const llm = await loadLlm();
    expect(llm.getClaude()).toBe(llm.getClaude());
    expect(constructorArgs).toEqual([{ apiKey: "test-key", maxRetries: 3 }]);
  });
});

describe("generateJson", () => {
  const schema = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false };

  it("sends the schema as structured output and parses the reply", async () => {
    create.mockResolvedValue(message('{"ok": true, "items": [1, 2]}'));
    const llm = await loadLlm();
    const result = await llm.generateJson<{ ok: boolean; items: number[] }>({
      model: llm.SMART_MODEL,
      prompt: "hello",
      system: "be brief",
      schema,
    });
    expect(result).toEqual({ ok: true, items: [1, 2] });
    expect(create).toHaveBeenCalledWith({
      model: llm.SMART_MODEL,
      max_tokens: 16000,
      system: "be brief",
      messages: [{ role: "user", content: "hello" }],
      output_config: { effort: "medium", format: { type: "json_schema", schema } },
    });
  });

  it("joins multiple text blocks and ignores non-text blocks", async () => {
    create.mockResolvedValue({
      stop_reason: "end_turn",
      content: [
        { type: "thinking", thinking: "hmm" },
        { type: "text", text: '{"ok":' },
        { type: "text", text: " false}" },
      ],
    });
    const llm = await loadLlm();
    expect(await llm.generateJson({ model: llm.FAST_MODEL, prompt: "p", schema })).toEqual({ ok: false });
  });

  it("omits system when none is given and honours overrides", async () => {
    create.mockResolvedValue(message("{}"));
    const llm = await loadLlm();
    await llm.generateJson({ model: llm.FAST_MODEL, prompt: "p", schema, maxTokens: 500, effort: "low" });
    const args = create.mock.calls[0][0];
    expect(args).not.toHaveProperty("system");
    expect(args.max_tokens).toBe(500);
    expect(args.output_config.effort).toBe("low");
  });

  it("throws with the label when Claude refuses", async () => {
    create.mockResolvedValue(message("", "refusal"));
    const llm = await loadLlm();
    await expect(llm.generateJson({ model: llm.FAST_MODEL, prompt: "p", schema, label: "Recap" })).rejects.toThrow(
      "[Recap] Claude declined"
    );
  });

  it("throws instead of parsing truncated JSON at max_tokens", async () => {
    create.mockResolvedValue(message('{"ok": tr', "max_tokens"));
    const llm = await loadLlm();
    await expect(llm.generateJson({ model: llm.FAST_MODEL, prompt: "p", schema })).rejects.toThrow(/cut off at max_tokens/);
  });

  it("surfaces invalid JSON as an error", async () => {
    create.mockResolvedValue(message("not json"));
    const llm = await loadLlm();
    await expect(llm.generateJson({ model: llm.FAST_MODEL, prompt: "p", schema })).rejects.toThrow(SyntaxError);
  });

  it("passes SDK errors through", async () => {
    create.mockRejectedValue(new Error("network down"));
    const llm = await loadLlm();
    await expect(llm.generateJson({ model: llm.FAST_MODEL, prompt: "p", schema })).rejects.toThrow("network down");
  });
});

describe("generateText", () => {
  it("returns trimmed text with low effort and 4000 tokens by default", async () => {
    create.mockResolvedValue(message("  summary here \n"));
    const llm = await loadLlm();
    expect(await llm.generateText({ model: llm.FAST_MODEL, prompt: "p" })).toBe("summary here");
    const args = create.mock.calls[0][0];
    expect(args.max_tokens).toBe(4000);
    expect(args.output_config).toEqual({ effort: "low" });
  });
});

describe("isRateLimitError", () => {
  it("recognises only the SDK's rate limit error", async () => {
    const llm = await loadLlm();
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const MockRateLimitError = Anthropic.RateLimitError as unknown as new () => Error;
    expect(llm.isRateLimitError(new MockRateLimitError())).toBe(true);
    expect(llm.isRateLimitError(new Error("rate limit token"))).toBe(false);
    expect(llm.isRateLimitError(undefined)).toBe(false);
  });
});
