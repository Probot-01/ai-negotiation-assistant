import { NextRequest, NextResponse } from "next/server";
import { checkEnv } from "@/lib/env";
import { chromaConnection } from "@/lib/db/vectorStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHROMA_TIMEOUT_MS = 2000;

async function chromaReachable(): Promise<boolean> {
  const { host, port, ssl } = chromaConnection();
  const base = `${ssl ? "https" : "http"}://${host}:${port}`;
  try {
    const res = await fetch(`${base}/api/v2/heartbeat`, {
      signal: AbortSignal.timeout(CHROMA_TIMEOUT_MS),
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * GET /api/health          liveness: 200 while the server process is up.
 * GET /api/health?ready=1  readiness: 503 unless env is valid and ChromaDB answers.
 * Public (see middleware.ts), so it reports pass/fail only, never variable names or values.
 */
export async function GET(req: NextRequest) {
  const readiness = req.nextUrl.searchParams.has("ready");
  const body: Record<string, unknown> = {
    status: "ok",
    uptimeSeconds: Math.round(process.uptime()),
  };

  if (!readiness) {
    return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
  }

  const env = checkEnv().ok;
  const chroma = await chromaReachable();
  const ready = env && chroma;
  body.status = ready ? "ok" : "unavailable";
  body.checks = { env, chroma };

  return NextResponse.json(body, {
    status: ready ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
