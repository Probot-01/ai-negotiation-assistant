/**
 * lib/llm.ts
 *
 * Shared Claude client for every LLM call in the app. Server-side only:
 * ANTHROPIC_API_KEY is read from the environment and never sent to the browser.
 */

import Anthropic from "@anthropic-ai/sdk";
import { assertWithinBudget, recordUsage } from "@/lib/observability/usage";

/** Latency-sensitive calls during a live meeting (coaching, compression, reranking, Q&A). */
export const FAST_MODEL = "claude-haiku-5-5";
/** Quality-sensitive calls: research extraction, strategy brief, post-meeting recap. */
export const SMART_MODEL = "claude-sonnet-5-5";

export type Effort = "low" | "medium" | "high";
export type SystemPrompt = string | Anthropic.TextBlockParam[];
export type JsonSchema = Record<string, unknown>;

let _client: Anthropic | null = null;

export function getClaude(): Anthropic {
  if (!_client) {
    if (!process.env.ANTHROPIC_API_KEY) {
      throw new Error("ANTHROPIC_API_KEY is not set. Add it to .env.local.");
    }
    // The SDK retries 408/409/429/5xx and connection errors with backoff.
    _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 3 });
  }
  return _client;
}

interface CallOptions {
  model: string;
  prompt: string;
  system?: SystemPrompt;
  maxTokens?: number;
  effort?: Effort;
}

/**
 * Every Claude call goes through here, so each one is checked against the
 * meeting's spending cap, timed, and recorded with its token usage and cost.
 */
async function createMessage(
  params: Anthropic.MessageCreateParamsNonStreaming,
  label: string
): Promise<Anthropic.Message> {
  assertWithinBudget(label);
  const started = Date.now();
  const message = await getClaude().messages.create(params);
  recordUsage({
    label,
    model: params.model,
    usage: message.usage,
    durationMs: Date.now() - started,
    stopReason: message.stop_reason,
  });
  return message;
}

function responseText(message: Anthropic.Message, label: string): string {
  if (message.stop_reason === "refusal") {
    throw new Error(`[${label}] Claude declined to answer this request.`);
  }
  if (message.stop_reason === "max_tokens") {
    throw new Error(`[${label}] Claude's response was cut off at max_tokens.`);
  }
  return message.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("")
    .trim();
}

/** Plain-text completion. */
export async function generateText(opts: CallOptions & { label?: string }): Promise<string> {
  const label = opts.label ?? "Claude";
  const message = await createMessage(
    {
      model: opts.model,
      max_tokens: opts.maxTokens ?? 4000,
      ...(opts.system ? { system: opts.system } : {}),
      messages: [{ role: "user", content: opts.prompt }],
      output_config: { effort: opts.effort ?? "low" },
    },
    label
  );
  return responseText(message, label);
}

/**
 * Structured output: Claude's reply is constrained to `schema` (JSON Schema,
 * every object needs `additionalProperties: false`) and returned parsed.
 */
export async function generateJson<T>(
  opts: CallOptions & { schema: JsonSchema; label?: string }
): Promise<T> {
  const label = opts.label ?? "Claude";
  const message = await createMessage(
    {
      model: opts.model,
      max_tokens: opts.maxTokens ?? 16000,
      ...(opts.system ? { system: opts.system } : {}),
      messages: [{ role: "user", content: opts.prompt }],
      output_config: {
        effort: opts.effort ?? "medium",
        format: { type: "json_schema", schema: opts.schema },
      },
    },
    label
  );
  return JSON.parse(responseText(message, label)) as T;
}

/** True when the error is Claude's API telling us to slow down. */
export function isRateLimitError(error: unknown): boolean {
  return error instanceof Anthropic.RateLimitError;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/**
 * Multi-turn plain-text completion, for role-play and chat. Consecutive turns
 * from the same role are merged, and the conversation must start with a user turn.
 */
export async function generateChatText(opts: {
  model: string;
  messages: ChatTurn[];
  system?: SystemPrompt;
  maxTokens?: number;
  effort?: Effort;
  label?: string;
}): Promise<string> {
  const merged: ChatTurn[] = [];
  for (const turn of opts.messages) {
    const last = merged[merged.length - 1];
    if (last && last.role === turn.role) {
      last.content = `${last.content}\n\n${turn.content}`;
    } else {
      merged.push({ ...turn });
    }
  }
  if (merged.length === 0 || merged[0].role !== "user") {
    throw new Error(`[${opts.label ?? "Claude"}] A chat must start with a user turn.`);
  }

  const label = opts.label ?? "Claude";
  const message = await createMessage(
    {
      model: opts.model,
      max_tokens: opts.maxTokens ?? 2000,
      ...(opts.system ? { system: opts.system } : {}),
      messages: merged,
      output_config: { effort: opts.effort ?? "low" },
    },
    label
  );
  return responseText(message, label);
}
