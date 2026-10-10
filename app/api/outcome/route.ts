import { NextRequest, NextResponse } from "next/server";
import { ingestDocument } from "@/lib/rag/retrieve";
import { saveOutcome } from "@/lib/db/outcomeStore";
import { isValidMeetingId } from "@/lib/security/meetingId";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const { meetingId, achievedGoal, finalOutcome, whatToImprove, setup, strategy, recap, allowTraining } = await req.json();

    if (!meetingId || !achievedGoal || !setup || !strategy || !recap) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    if (!isValidMeetingId(meetingId)) {
      return NextResponse.json({ error: "Invalid meetingId" }, { status: 400 });
    }

    // This outcome data explicitly links "successful tactics" to "final outcomes" 
    // for future analysis in RAG.
    const ingestContent = `
OUTCOME TRACKING:
Goal Achieved: ${achievedGoal}
Final Outcome: ${finalOutcome || "Not provided"}
What To Do Differently Next Time: ${whatToImprove || "Not provided"}
    `.trim();

    await ingestDocument(meetingId, ingestContent, {
      sourceType: "outcome",
      sourceDate: new Date().toISOString()
    });

    // Save to the long-term competitive moat dataset
    saveOutcome(meetingId, {
      achievedGoal,
      finalOutcome: finalOutcome || "",
      lessonsLearned: whatToImprove || "",
      setup,
      strategy,
      recap,
      allowTraining: allowTraining === true
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[/api/outcome] Error:", error);
    return NextResponse.json({ error: "Failed to track outcome" }, { status: 500 });
  }
}
