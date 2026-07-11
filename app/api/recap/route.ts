import { NextRequest, NextResponse } from "next/server";
import { RecapAgent } from "@/lib/agents/RecapAgent";
import { ingestDocument } from "@/lib/rag/retrieve";
import type { MeetingSetup } from "@/types/meeting";
import type { StrategyBrief } from "@/types/strategy";
import type { Commitment } from "@/types/commitment";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { meetingId, setup, fullTranscript, strategy, commitments } = body as {
      meetingId: string;
      setup: MeetingSetup;
      fullTranscript: string;
      strategy: StrategyBrief;
      commitments: Commitment[];
    };

    if (!meetingId || !setup || !strategy) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    if (!fullTranscript || fullTranscript.length < 10) {
      return NextResponse.json(
        { error: 'Transcript is empty or too short to generate a recap' },
        { status: 400 }
      );
    }

    const agent = new RecapAgent();
    const recap = await agent.run(setup, fullTranscript, strategy, commitments);

    // This enables future meetings with this same counterparty to retrieve history from this meeting via RAG — 
    // 'what did they say about budget in the last meeting?' becomes answerable.
    const ingestContent = `
MEETING RECAP WITH ${setup.counterpartyCompany}
Meeting Topic: ${setup.meetingTopic}

SUMMARY:
${recap.outcome}

WHAT WORKED:
${recap.whatWorked}

WHAT TO IMPROVE:
${recap.whatToImprove}

ACTION ITEMS:
${JSON.stringify(recap.actionItems, null, 2)}

FULL TRANSCRIPT:
${fullTranscript}
    `.trim();

    try {
      await ingestDocument(meetingId, ingestContent, {
        sourceType: "recap",
        sourceDate: new Date().toISOString()
      });
    } catch (dbErr) {
      console.error("[/api/recap] Failed to ingest recap into ChromaDB (non-fatal):", dbErr);
    }

    return NextResponse.json(recap);
  } catch (error) {
    console.error("[/api/recap] Error:", error);
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    
    if (msg.includes("rate limit") || msg.includes("429") || msg.includes("413") || msg.includes("overwhelmed")) {
      return NextResponse.json(
        { error: "Groq's 12k TPM rate limit was reached. Please wait 60 seconds for the bucket to refill, then try again." }, 
        { status: 429 }
      );
    }
    
    return NextResponse.json({ error: "Failed to generate recap" }, { status: 500 });
  }
}
