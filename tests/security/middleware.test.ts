import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { middleware } from "@/middleware";
import { SESSION_COOKIE, createSessionToken } from "@/lib/security/session";

const SECRET = "s3cret-password";

function request(pathname: string, cookie?: string) {
  const headers = new Headers();
  if (cookie !== undefined) headers.set("cookie", `${SESSION_COOKIE}=${cookie}`);
  return new NextRequest(new URL(pathname, "http://localhost:3000"), { headers });
}

/** NextResponse.next() marks the response with this header. */
const passedThrough = (res: Response) => res.headers.get("x-middleware-next") === "1";

describe("middleware with APP_ACCESS_PASSWORD set", () => {
  it("lets the login page and login API through without a cookie", async () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", SECRET);
    expect(passedThrough(await middleware(request("/login")))).toBe(true);
    expect(passedThrough(await middleware(request("/api/auth/login")))).toBe(true);
  });

  it("returns 401 JSON for API calls without a session", async () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", SECRET);
    const res = await middleware(request("/api/analyze"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
  });

  it("redirects pages to /login and keeps the original path in ?next", async () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", SECRET);
    const res = await middleware(request("/meeting?tab=live"));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/meeting?tab=live");
  });

  it("accepts a valid session cookie", async () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", SECRET);
    const token = await createSessionToken(SECRET);
    expect(passedThrough(await middleware(request("/api/analyze", token)))).toBe(true);
    expect(passedThrough(await middleware(request("/meeting", token)))).toBe(true);
  });

  it("rejects a cookie signed with another password", async () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", SECRET);
    const token = await createSessionToken("previous-password");
    const res = await middleware(request("/api/delete", token));
    expect(res.status).toBe(401);
  });

  it("does not treat lookalike paths as public", async () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", SECRET);
    expect((await middleware(request("/api/auth/login/../../analyze"))).status).toBe(401);
    expect((await middleware(request("/api/auth/logout"))).status).toBe(401);
  });
});

describe("middleware without APP_ACCESS_PASSWORD", () => {
  it("is open in development", async () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(passedThrough(await middleware(request("/api/analyze")))).toBe(true);
  });

  it("is closed in production, with JSON for APIs and text for pages", async () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", "");
    vi.stubEnv("NODE_ENV", "production");
    const api = await middleware(request("/api/analyze"));
    expect(api.status).toBe(503);
    expect((await api.json()).error).toMatch(/APP_ACCESS_PASSWORD/);
    const page = await middleware(request("/"));
    expect(page.status).toBe(503);
    expect(await page.text()).toMatch(/APP_ACCESS_PASSWORD/);
  });
});
