import { NextRequest } from "next/server";
import { StrategyAgent } from "@/lib/agents/StrategyAgent";
import { StrategyRequestSchema } from "@/types/agents";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = StrategyRequestSchema.safeParse(body);

    if (!parsed.success) {
      return new Response(
        JSON.stringify({ error: "Invalid request", details: parsed.error.flatten() }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    const agent = new StrategyAgent();
    const stream = await agent.runStreaming(parsed.data);

    return new Response(stream, {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  } catch (error) {
    console.error("[/api/strategy] Error:", error);
    return new Response(
      JSON.stringify({ error: "Strategy agent failed", message: String(error) }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
