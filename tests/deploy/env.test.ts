import { describe, expect, it, vi } from "vitest";
import { checkEnv, enforceEnvOnStartup, validateEnvOnStartup } from "@/lib/env";

const FULL = {
  ANTHROPIC_API_KEY: "sk-ant-test",
  DEEPGRAM_API_KEY: "dg-test",
  APP_ACCESS_PASSWORD: "a-long-enough-password",
  TAVILY_API_KEY: "tvly-test",
  CHROMA_HOST: "chroma",
  CHROMA_PORT: "8000",
};

describe("checkEnv", () => {
  it("passes with every variable set", () => {
    expect(checkEnv(FULL)).toEqual({ ok: true, missing: [], invalid: [], warnings: [] });
  });

  it("lists missing required variables, treating blank as missing", () => {
    const report = checkEnv({ ...FULL, ANTHROPIC_API_KEY: "  ", DEEPGRAM_API_KEY: undefined });
    expect(report.ok).toBe(false);
    expect(report.missing).toEqual(["ANTHROPIC_API_KEY", "DEEPGRAM_API_KEY"]);
  });

  it("rejects a non-numeric CHROMA_PORT", () => {
    const report = checkEnv({ ...FULL, CHROMA_PORT: "eight" });
    expect(report.ok).toBe(false);
    expect(report.invalid).toHaveLength(1);
  });

  it("only warns about optional gaps and a short password", () => {
    const report = checkEnv({ ...FULL, TAVILY_API_KEY: "", CHROMA_HOST: undefined, APP_ACCESS_PASSWORD: "short" });
    expect(report.ok).toBe(true);
    expect(report.warnings).toHaveLength(3);
  });
});

describe("validateEnvOnStartup", () => {
  it("throws in production when something required is missing", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => validateEnvOnStartup({ ...FULL, NODE_ENV: "production", APP_ACCESS_PASSWORD: "" })).toThrow(
      /APP_ACCESS_PASSWORD is not set/
    );
  });

  it("only warns in development", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const report = validateEnvOnStartup({ NODE_ENV: "development" });
    expect(report.ok).toBe(false);
    expect(warn).toHaveBeenCalled();
  });
});

describe("enforceEnvOnStartup", () => {
  it("exits the process in production when config is broken", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    enforceEnvOnStartup({ NODE_ENV: "production" });
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("does not exit when config is valid", () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    enforceEnvOnStartup({ ...FULL, NODE_ENV: "production" });
    expect(exit).not.toHaveBeenCalled();
  });
});

describe("checkEnv optional settings", () => {
  it("rejects malformed retention, cost cap, proxy hops, cookie and log settings", () => {
    const report = checkEnv({
      ...FULL,
      MEETING_RETENTION_DAYS: "ninety",
      MEETING_COST_CAP_USD: "-1",
      TRUST_PROXY_HOPS: "yes",
      COOKIE_SECURE: "maybe",
      LOG_LEVEL: "loud",
      BACKUP_KEEP: "weekly",
    });
    expect(report.ok).toBe(false);
    expect(report.invalid).toHaveLength(6);
  });

  it("accepts valid values", () => {
    const report = checkEnv({
      ...FULL,
      MEETING_RETENTION_DAYS: "0",
      MEETING_COST_CAP_USD: "2.5",
      TRUST_PROXY_HOPS: "1",
      COOKIE_SECURE: "true",
      LOG_LEVEL: "debug",
      BACKUP_KEEP: "14",
      BACKUP_DIR: "/backups",
    });
    expect(report).toEqual({ ok: true, missing: [], invalid: [], warnings: [] });
  });
});
