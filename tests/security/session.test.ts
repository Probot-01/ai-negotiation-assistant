import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_MAX_AGE_SECONDS,
  createSessionToken,
  getAccessPassword,
  passwordMatches,
  secureCookies,
  verifySessionToken,
} from "@/lib/security/session";

const SECRET = "correct horse battery staple";

afterEach(() => {
  vi.useRealTimers();
});

describe("getAccessPassword", () => {
  it("returns undefined when unset or empty", () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", "");
    expect(getAccessPassword()).toBeUndefined();
  });

  it("returns the configured password", () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", SECRET);
    expect(getAccessPassword()).toBe(SECRET);
  });
});

describe("session tokens", () => {
  it("verifies a freshly created token", async () => {
    const token = await createSessionToken(SECRET);
    expect(await verifySessionToken(token, SECRET)).toBe(true);
  });

  it("rejects a token signed with a different password", async () => {
    const token = await createSessionToken("old password");
    expect(await verifySessionToken(token, SECRET)).toBe(false);
  });

  it("rejects a token whose expiry was edited", async () => {
    const token = await createSessionToken(SECRET);
    const [expires, sig] = token.split(".");
    const forged = `${Number(expires) + 1000}.${sig}`;
    expect(await verifySessionToken(forged, SECRET)).toBe(false);
  });

  it("rejects an expired token", async () => {
    const token = await createSessionToken(SECRET);
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + (SESSION_MAX_AGE_SECONDS + 60) * 1000);
    expect(await verifySessionToken(token, SECRET)).toBe(false);
  });

  it.each([undefined, "", "garbage", "123", ".abc", "abc.def", "123."])("rejects malformed token %j", async (token) => {
    expect(await verifySessionToken(token, SECRET)).toBe(false);
  });
});

describe("passwordMatches", () => {
  it("matches only the exact password", async () => {
    expect(await passwordMatches(SECRET, SECRET)).toBe(true);
    expect(await passwordMatches(SECRET + " ", SECRET)).toBe(false);
    expect(await passwordMatches("", SECRET)).toBe(false);
  });
});

describe("secureCookies", () => {
  it("is on in production unless COOKIE_SECURE turns it off", () => {
    expect(secureCookies({ NODE_ENV: "production" })).toBe(true);
    expect(secureCookies({ NODE_ENV: "production", COOKIE_SECURE: "false" })).toBe(false);
    expect(secureCookies({ NODE_ENV: "development" })).toBe(false);
    expect(secureCookies({ NODE_ENV: "development", COOKIE_SECURE: "true" })).toBe(true);
  });
});
