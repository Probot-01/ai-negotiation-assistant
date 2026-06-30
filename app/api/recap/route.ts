import { NextRequest, NextResponse } from "next/server";
import { RecapAgent } from "@/lib/agents/RecapAgent";
import { RecapRequestSchema } from "@/types/agents";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = RecapRequestSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const agent = new RecapAgent();
    const result = await agent.run(parsed.data);

    return NextResponse.json(result);
  } catch (error) {
    console.error("[/api/recap] Error:", error);
    return NextResponse.json(
      { error: "Recap agent failed", message: String(error) },
      { status: 500 }
    );
  }
}
