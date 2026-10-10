import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";
import { middleware } from "@/middleware";

const req = (path: string) => new NextRequest(new URL(path, "http://localhost:3000"));

function setFullEnv() {
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test");
  vi.stubEnv("DEEPGRAM_API_KEY", "dg-test");
  vi.stubEnv("APP_ACCESS_PASSWORD", "a-long-enough-password");
}

describe("/api/health", () => {
  it("answers liveness without touching ChromaDB", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const res = await GET(req("/api/health"));
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("ok");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("is ready when env is valid and ChromaDB answers", async () => {
    setFullEnv();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    const res = await GET(req("/api/health?ready=1"));
    expect(res.status).toBe(200);
    expect((await res.json()).checks).toEqual({ env: true, chroma: true });
  });

  it("returns 503 when ChromaDB is down, without leaking variable names", async () => {
    setFullEnv();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("ECONNREFUSED"));
    const res = await GET(req("/api/health?ready=1"));
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).toContain('"chroma":false');
    expect(text).not.toContain("API_KEY");
  });

  it("is reachable through the login gate without a session", async () => {
    vi.stubEnv("APP_ACCESS_PASSWORD", "a-long-enough-password");
    const res = await middleware(req("/api/health"));
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });
});
