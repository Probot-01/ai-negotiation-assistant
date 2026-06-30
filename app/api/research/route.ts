import { NextRequest, NextResponse } from "next/server";
import { ResearchAgent } from "@/lib/agents/ResearchAgent";
import { ResearchRequestSchema } from "@/types/agents";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = ResearchRequestSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const agent = new ResearchAgent();
    const result = await agent.run(parsed.data);

    return NextResponse.json(result);
  } catch (error) {
    console.error("[/api/research] Error:", error);
    return NextResponse.json(
      { error: "Research agent failed", message: String(error) },
      { status: 500 }
    );
  }
}
