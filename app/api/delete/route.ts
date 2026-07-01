import { NextRequest, NextResponse } from "next/server";
import { deleteMeetingCollection } from "@/lib/db/vectorStore";
import fs from "fs";
import path from "path";

export const runtime = "nodejs";

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const meetingId = searchParams.get("meetingId");

    if (!meetingId) {
      return NextResponse.json({ error: "Missing meetingId" }, { status: 400 });
    }

    // 1. Delete the ChromaDB collection
    await deleteMeetingCollection(meetingId);

    // 2. Delete Knowledge Graph if it exists
    const graphPath = path.join(process.cwd(), "data", "graphs", `${meetingId}.json`);
    if (fs.existsSync(graphPath)) {
      fs.unlinkSync(graphPath);
    }

    // 3. Delete Outcome record if it exists
    const outcomePath = path.join(process.cwd(), "data", "outcomes", `${meetingId}.json`);
    if (fs.existsSync(outcomePath)) {
      fs.unlinkSync(outcomePath);
    }

    return NextResponse.json({ success: true, message: "Meeting data permanently deleted." });
  } catch (error) {
    console.error("[/api/delete] Error:", error);
    return NextResponse.json({ error: "Failed to delete meeting data" }, { status: 500 });
  }
}
