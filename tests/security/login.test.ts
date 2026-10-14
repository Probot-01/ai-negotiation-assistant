import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_FAILURES, WINDOW_MS, clientKey, loginRetryAfterMs } from "@/lib/security/loginRateLimit";

const SECRET = "the-password";
let POST: typeof import("@/app/api/auth/login/route").POST;

beforeEach(async () => {
  vi.stubEnv("APP_ACCESS_PASSWORD", SECRET);
  // These tests tell clients apart by X-Forwarded-For, as behind one trusted proxy.
  vi.stubEnv("TRUST_PROXY_HOPS", "1");
  vi.useFakeTimers({ toFake: ["Date"] });
  // Skip the route's 500 ms anti-guessing delay.
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void) => {
    fn();
    return 0;
  }) as unknown as typeof setTimeout);
  vi.resetModules();
  ({ POST } = await import("@/app/api/auth/login/route"));
});

afterEach(() => {
  vi.useRealTimers();
});

function login(password: string, ip = "203.0.113.7") {
  return POST(
    new NextRequest("http://localhost/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ password }),
      headers: { "content-type": "application/json", "x-forwarded-for": `6.6.6.6, ${ip}` },
    })
  );
}

describe("POST /api/auth/login", () => {
  it("sets an httpOnly session cookie on the right password", async () => {
    const res = await login(SECRET);
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/negoiq_session=\d+\.[0-9a-f]{64}/);
    expect(cookie.toLowerCase()).toContain("httponly");
  });

  it("rejects a wrong password with 401", async () => {
    expect((await login("nope")).status).toBe(401);
  });

  it(`locks a client out after ${MAX_FAILURES} wrong passwords, even for the right one`, async () => {
    for (let i = 0; i < MAX_FAILURES; i++) expect((await login("wrong")).status).toBe(401);
    const locked = await login(SECRET);
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    // Other clients are unaffected.
    expect((await login(SECRET, "198.51.100.2")).status).toBe(200);
  });

  it("lets the client back in once the window passes", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) await login("wrong", "192.0.2.9");
    expect((await login(SECRET, "192.0.2.9")).status).toBe(429);
    vi.setSystemTime(Date.now() + WINDOW_MS + 1000);
    expect((await login(SECRET, "192.0.2.9")).status).toBe(200);
  });

  it("clears failures after a successful login", async () => {
    for (let i = 0; i < MAX_FAILURES - 1; i++) await login("wrong", "192.0.2.10");
    expect((await login(SECRET, "192.0.2.10")).status).toBe(200);
    expect(loginRetryAfterMs("192.0.2.10")).toBe(0);
    expect((await login("wrong", "192.0.2.10")).status).toBe(401);
  });

  it("returns 503 when no password is configured", async () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", "");
    expect((await login(SECRET)).status).toBe(503);
  });
});

describe("clientKey", () => {
  it("ignores X-Forwarded-For with no trusted proxy, so spoofing it doesn't reset the lockout", () => {
    vi.stubEnv("TRUST_PROXY_HOPS", "");
    expect(clientKey(new Headers({ "x-forwarded-for": "1.1.1.1" }))).toBe("local");
    expect(clientKey(new Headers({ "x-forwarded-for": "2.2.2.2" }))).toBe("local");
    vi.unstubAllEnvs();
  });
});
