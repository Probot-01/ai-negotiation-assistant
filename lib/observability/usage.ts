/**
 * lib/observability/usage.ts
 *
 * Token and cost tracking for every Claude call, totalled per meeting.
 *
 * Routes tag their work with a meeting by wrapping it in `withMeeting(meetingId, fn)`;
 * every Claude call made inside (however deep) is then counted against that meeting.
 * Totals are kept in memory and saved to data/usage/<meetingId>.json after every call,
 * so they survive restarts. (On a serverless host each instance has its own disk; move
 * this to the database when meetings move there.) Each call is also written to the
 * structured log.
 *
 * Optional cap: set MEETING_COST_CAP_USD and calls for a meeting that has already
 * spent that much are refused with UsageCapError before they reach Claude.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { meetingDataPath } from "@/lib/security/meetingId";
import { isMeetingDeleted } from "@/lib/privacy/tombstones";
import { logger } from "./logger";

/** USD per million tokens. Source: Anthropic pricing, checked 2026-10-10. */
interface ModelPrice {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  /** Prompts above this many input tokens are billed at `longContext` rates. */
  longContextThreshold?: number;
  longContext?: { input: number; output: number; cacheWrite: number; cacheRead: number };
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheWrite: 0.125,
    cacheRead: 0.01,
    longContextThreshold: 100_000,
    longContext: { input: 0.5, output: 2.5, cacheWrite: 0.625, cacheRead: 0.05 },
  },
};

/** The subset of the Messages API `usage` object we read. Every field may be missing. */
export interface TokenUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export interface UsageTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  costUsd: number;
  /** Cost broken down by call label, e.g. { "Live coach": 0.02, "Recap": 0.05 }. */
  byLabel: Record<string, number>;
}

export class UsageCapError extends Error {
  constructor(public readonly meetingId: string, public readonly capUsd: number) {
    super(`This meeting has reached its AI spending cap of $${capUsd.toFixed(2)}.`);
    this.name = "UsageCapError";
  }
}

/** Estimated USD cost of one call. Unknown models cost 0 and are flagged in the log. */
export function estimateCost(model: string, usage: TokenUsage | null | undefined): number | null {
  const price = MODEL_PRICES[model];
  if (!price || !usage) return price ? 0 : null;

  const input = usage.input_tokens ?? 0;
  const output = usage.output_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;

  const promptTokens = input + cacheWrite + cacheRead;
  const rates =
    price.longContext && price.longContextThreshold && promptTokens > price.longContextThreshold
      ? price.longContext
      : price;

  return (input * rates.input + output * rates.output + cacheWrite * rates.cacheWrite + cacheRead * rates.cacheRead) / 1_000_000;
}

// ── Per-meeting attribution ─────────────────────────────────────────────────

const meetingScope = new AsyncLocalStorage<string>();

/** Runs `fn` with every Claude call inside it attributed to `meetingId`. */
export function withMeeting<T>(meetingId: string | null | undefined, fn: () => T): T {
  return meetingId ? meetingScope.run(meetingId, fn) : fn();
}

export function currentMeetingId(): string | undefined {
  return meetingScope.getStore();
}

// ── Totals ──────────────────────────────────────────────────────────────────

const MAX_TRACKED_MEETINGS = 1000;
const totals = new Map<string, UsageTotals>();

function emptyTotals(): UsageTotals {
  return { calls: 0, inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, costUsd: 0, byLabel: {} };
}

/** data/usage/<meetingId>.json, or USAGE_DATA_DIR/<meetingId>.json when set (tests). */
export function usageFilePath(meetingId: string): string {
  const dir = process.env.USAGE_DATA_DIR;
  if (dir) {
    meetingDataPath("usage", meetingId); // validates the id
    return path.join(dir, `${meetingId}.json`);
  }
  return meetingDataPath("usage", meetingId);
}

function isTotals(value: unknown): value is UsageTotals {
  const v = value as UsageTotals | null;
  return !!v && typeof v === "object" && typeof v.calls === "number" && typeof v.costUsd === "number" &&
    typeof v.byLabel === "object" && v.byLabel !== null;
}

function loadFromDisk(meetingId: string): UsageTotals | null {
  try {
    const file = usageFilePath(meetingId);
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, "utf-8"));
    return isTotals(parsed) ? { ...emptyTotals(), ...parsed } : null;
  } catch (error) {
    logger.warn("usage.load_failed", { meetingId, error });
    return null;
  }
}

function saveToDisk(meetingId: string, t: UsageTotals): void {
  if (isMeetingDeleted(meetingId)) return;
  try {
    const file = usageFilePath(meetingId);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Write then rename, so a crash mid-write never leaves a half-written file.
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(t, null, 2));
    fs.renameSync(tmp, file);
  } catch (error) {
    // Tracking must never break a Claude call.
    logger.warn("usage.save_failed", { meetingId, error });
  }
}

/** The meeting's totals from memory, falling back to its file on disk. */
function totalsFor(meetingId: string): UsageTotals | undefined {
  let t = totals.get(meetingId);
  if (!t) {
    const loaded = loadFromDisk(meetingId);
    if (loaded) {
      remember(meetingId, loaded);
      t = loaded;
    }
  }
  return t;
}

function remember(meetingId: string, t: UsageTotals) {
  if (totals.size >= MAX_TRACKED_MEETINGS) {
    // Drop the oldest meeting from memory; its file on disk is kept.
    const oldest = totals.keys().next().value;
    if (oldest !== undefined) totals.delete(oldest);
  }
  totals.set(meetingId, t);
}

export function getMeetingUsage(meetingId: string): UsageTotals {
  const found = totalsFor(meetingId);
  return found ? { ...found, byLabel: { ...found.byLabel } } : emptyTotals();
}

/** Clears in-memory totals only (tests). Files on disk are untouched. */
export function resetUsage(meetingId?: string): void {
  if (meetingId) totals.delete(meetingId);
  else totals.clear();
}

/**
 * Forgets a meeting's usage everywhere: memory and data/usage/<meetingId>.json.
 * Called when a user deletes a meeting's data.
 */
export function deleteMeetingUsage(meetingId: string): boolean {
  totals.delete(meetingId);
  const file = usageFilePath(meetingId);
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  return true;
}

function costCapUsd(): number | null {
  const raw = process.env.MEETING_COST_CAP_USD;
  if (!raw) return null;
  const cap = Number(raw);
  return Number.isFinite(cap) && cap > 0 ? cap : null;
}

/** Throws UsageCapError when the current meeting has already spent its cap. */
export function assertWithinBudget(label: string): void {
  const meetingId = currentMeetingId();
  const cap = costCapUsd();
  if (!meetingId || cap === null) return;
  const spent = totalsFor(meetingId)?.costUsd ?? 0;
  if (spent >= cap) {
    logger.warn("llm.cap_reached", { meetingId, label, spentUsd: round(spent), capUsd: cap });
    throw new UsageCapError(meetingId, cap);
  }
}

function round(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

/** Records one finished Claude call: logs it and adds it to the meeting's totals. */
export function recordUsage(call: {
  label: string;
  model: string;
  usage: TokenUsage | null | undefined;
  durationMs: number;
  stopReason?: string | null;
}): void {
  const meetingId = currentMeetingId();
  const cost = estimateCost(call.model, call.usage);
  const u = call.usage ?? {};

  logger.info("llm.call", {
    label: call.label,
    model: call.model,
    meetingId,
    durationMs: call.durationMs,
    stopReason: call.stopReason ?? undefined,
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    costUsd: cost === null ? undefined : round(cost),
    unpricedModel: cost === null ? true : undefined,
  });

  // A call that finished after its meeting was deleted must not write the totals back.
  if (!meetingId || isMeetingDeleted(meetingId)) return;

  let t = totalsFor(meetingId);
  if (!t) {
    t = emptyTotals();
    remember(meetingId, t);
  }
  t.calls += 1;
  t.inputTokens += u.input_tokens ?? 0;
  t.outputTokens += u.output_tokens ?? 0;
  t.cacheWriteTokens += u.cache_creation_input_tokens ?? 0;
  t.cacheReadTokens += u.cache_read_input_tokens ?? 0;
  t.costUsd = round(t.costUsd + (cost ?? 0));
  t.byLabel[call.label] = round((t.byLabel[call.label] ?? 0) + (cost ?? 0));
  saveToDisk(meetingId, t);
}
