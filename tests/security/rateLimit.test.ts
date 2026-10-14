import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkRateLimit, clientKey, rateLimitRuleFor, resetRateLimits } from "@/lib/security/rateLimit";
import { middleware } from "@/middleware";

beforeEach(() => resetRateLimits());

describe("rateLimitRuleFor", () => {
  it("limits login hardest and leaves pages and GETs alone", () => {
    expect(rateLimitRuleFor("/api/auth/login", "POST")?.limit).toBe(10);
    expect(rateLimitRuleFor("/api/analyze", "POST")?.bucket).toBe("analyze");
    expect(rateLimitRuleFor("/api/rehearsal/reply", "POST")?.bucket).toBe("api");
    expect(rateLimitRuleFor("/api/usage", "GET")).toBeNull();
    expect(rateLimitRuleFor("/meeting", "GET")).toBeNull();
  });

  it("limits the Deepgram token route even though it is a GET", () => {
    expect(rateLimitRuleFor("/api/deepgram/token", "GET")).toEqual({ bucket: "deepgram", limit: 30, windowMs: 60_000 });
  });
});

describe("checkRateLimit", () => {
  const rule = { bucket: "t", limit: 3, windowMs: 60_000 };

  it("allows up to the limit, then blocks until the window resets", () => {
    const t0 = 1_000_000;
    expect([1, 2, 3].map(() => checkRateLimit("ip", rule, t0).allowed)).toEqual([true, true, true]);
    const blocked = checkRateLimit("ip", rule, t0 + 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(59);
    expect(checkRateLimit("ip", rule, t0 + 60_000).allowed).toBe(true);
  });

  it("counts each client and bucket separately", () => {
    for (let i = 0; i < 3; i++) checkRateLimit("a", rule);
    expect(checkRateLimit("a", rule).allowed).toBe(false);
    expect(checkRateLimit("b", rule).allowed).toBe(true);
    expect(checkRateLimit("a", { ...rule, bucket: "other" }).allowed).toBe(true);
  });
});

describe("clientKey", () => {
  it("uses the platform IP when there is one", () => {
    expect(clientKey(new Headers({ "x-forwarded-for": "6.6.6.6" }), "1.2.3.4")).toBe("1.2.3.4");
  });

  it("ignores client-set forwarding headers unless a proxy is trusted", () => {
    vi.stubEnv("TRUST_PROXY_HOPS", "");
    const h = new Headers({ "x-forwarded-for": "6.6.6.6", "x-real-ip": "9.9.9.9" });
    expect(clientKey(h)).toBe("local");
    vi.unstubAllEnvs();
  });
});

describe("middleware rate limiting", () => {
  // Clients are told apart by X-Forwarded-For, as behind one trusted proxy.
  beforeEach(() => vi.stubEnv("TRUST_PROXY_HOPS", "1"));
  afterEach(() => vi.unstubAllEnvs());

  function login(ip: string) {
    return new NextRequest(new URL("/api/auth/login", "http://localhost:3000"), {
      method: "POST",
      headers: { "x-forwarded-for": ip },
    });
  }

  it("returns 429 with Retry-After after 10 login attempts a minute", async () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", "pw");
    for (let i = 0; i < 10; i++) {
      expect((await middleware(login("5.5.5.5"))).status).not.toBe(429);
    }
    const res = await middleware(login("5.5.5.5"));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await middleware(login("6.6.6.6"))).status).not.toBe(429);
  });

  it("can be switched off with RATE_LIMIT_DISABLED", async () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", "pw");
    vi.stubEnv("RATE_LIMIT_DISABLED", "1");
    for (let i = 0; i < 15; i++) {
      expect((await middleware(login("7.7.7.7"))).status).not.toBe(429);
    }
  });
});
