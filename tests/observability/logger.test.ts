import { afterEach, describe, expect, it, vi } from "vitest";
import { logger, serializeError } from "@/lib/observability/logger";

afterEach(() => vi.restoreAllMocks());

function lastLine(spy: ReturnType<typeof vi.spyOn>) {
  return JSON.parse(spy.mock.calls.at(-1)![0] as string);
}

describe("logger", () => {
  it("writes one JSON object per line with timestamp, level and event", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    logger.info("llm.call", { label: "Recap", costUsd: 0.01 });
    const line = lastLine(spy);
    expect(line).toMatchObject({ level: "info", event: "llm.call", label: "Recap", costUsd: 0.01 });
    expect(new Date(line.ts).toString()).not.toBe("Invalid Date");
  });

  it("routes warnings and errors to the matching console method and serializes errors", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    logger.warn("thing.slow");
    logger.error("thing.failed", { error: new TypeError("boom") });
    expect(lastLine(warn).event).toBe("thing.slow");
    expect(lastLine(error).error).toMatchObject({ name: "TypeError", message: "boom" });
  });

  it("drops messages below LOG_LEVEL", () => {
    vi.stubEnv("LOG_LEVEL", "warn");
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    logger.info("quiet");
    expect(spy).not.toHaveBeenCalled();
  });

  it("survives fields that can't be serialized", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    logger.info("odd", { circular });
    expect(lastLine(spy)).toMatchObject({ event: "odd", note: "fields not serializable" });
  });

  it("serializeError handles non-Error values", () => {
    expect(serializeError("plain")).toEqual({ message: "plain" });
  });
});
