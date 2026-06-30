import { NextRequest } from "next/server";
import { LiveMonitorAgent } from "@/lib/agents/LiveMonitorAgent";
import { AnalyzeRequestSchema } from "@/types/agents";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = AnalyzeRequestSchema.safeParse(body);

    if (!parsed.success) {
      return new Response(
        JSON.stringify({ error: "Invalid request", details: parsed.error.flatten() }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    const agent = new LiveMonitorAgent();
    const stream = await agent.runStreaming(parsed.data);

    return new Response(stream, {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  } catch (error) {
    console.error("[/api/analyze] Error:", error);
    return new Response(
      JSON.stringify({ error: "Live monitor agent failed", message: String(error) }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
