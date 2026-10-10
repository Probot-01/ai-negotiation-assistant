/**
 * lib/observability/logger.ts
 *
 * Structured logging: one JSON object per line, so logs can be searched and
 * shipped to any log service without parsing free text.
 *
 *   logger.info("llm.call", { label: "Recap", costUsd: 0.012 })
 *   → {"ts":"2026-10-10T21:00:00.000Z","level":"info","event":"llm.call","label":"Recap","costUsd":0.012}
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogFields = Record<string, unknown>;

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function minLevel(): LogLevel {
  const configured = process.env.LOG_LEVEL?.toLowerCase();
  return configured && configured in LEVEL_ORDER ? (configured as LogLevel) : "info";
}

/** Errors don't survive JSON.stringify, so turn them into plain objects. */
export function serializeError(error: unknown): LogFields {
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack };
  }
  return { message: String(error) };
}

function normalize(fields: LogFields): LogFields {
  const out: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    out[key] = value instanceof Error ? serializeError(value) : value;
  }
  return out;
}

export function log(level: LogLevel, event: string, fields: LogFields = {}): void {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[minLevel()]) return;

  let line: string;
  try {
    line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...normalize(fields) });
  } catch {
    // Circular or otherwise unserializable fields: keep the event, drop the details.
    line = JSON.stringify({ ts: new Date().toISOString(), level, event, note: "fields not serializable" });
  }

  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (event: string, fields?: LogFields) => log("debug", event, fields),
  info: (event: string, fields?: LogFields) => log("info", event, fields),
  warn: (event: string, fields?: LogFields) => log("warn", event, fields),
  error: (event: string, fields?: LogFields) => log("error", event, fields),
};
