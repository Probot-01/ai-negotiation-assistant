import { NextRequest, NextResponse } from "next/server";
import { StrategyAgent } from "@/lib/agents/strategyAgent";
import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const setup = body.setup as MeetingSetup;
    const research = body.research as ResearchSummary;

    if (!setup || !research) {
      return NextResponse.json(
        { error: "Invalid request, missing setup or research summary" },
        { status: 400 }
      );
    }

    const agent = new StrategyAgent();
    const result = await agent.run(setup, research);

    return NextResponse.json(result);
  } catch (error) {
    console.error("[/api/strategy] Error:", error);
    return NextResponse.json(
      { error: "Strategy agent failed", message: String(error) },
      { status: 500 }
    );
  }
}
