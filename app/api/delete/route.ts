import { NextRequest, NextResponse } from "next/server";
import { isValidMeetingId } from "@/lib/security/meetingId";
import { SearchIndexDeleteError, deleteMeetingData } from "@/lib/privacy/deleteMeetingData";

export const runtime = "nodejs";

export async function DELETE(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const meetingId = searchParams.get("meetingId");

  if (!isValidMeetingId(meetingId)) {
    return NextResponse.json({ error: "Missing or invalid meetingId" }, { status: 400 });
  }

  try {
    // ChromaDB collection plus the knowledge graph, outcome record, consent log and activity file.
    const result = await deleteMeetingData(meetingId);
    return NextResponse.json({ success: true, ...result, message: "Meeting data permanently deleted." });
  } catch (error) {
    console.error("[/api/delete] Error:", error);
    if (error instanceof SearchIndexDeleteError) {
      return NextResponse.json(
        { error: "The search database couldn't be reached, so nothing was deleted. Make sure ChromaDB is running and try again." },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: "Failed to delete meeting data" }, { status: 500 });
  }
}
