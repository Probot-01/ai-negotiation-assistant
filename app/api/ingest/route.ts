import { NextRequest, NextResponse } from "next/server";
import { ingestDocument } from "@/lib/rag/retrieve";
import { IngestRequestSchema } from "@/types/rag";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const metaRaw = formData.get("meta") as string | null;

    const meetingId = formData.get("meetingId") as string | null;

    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }
    if (!meetingId) {
      return NextResponse.json({ error: "No meetingId provided" }, { status: 400 });
    }

    const meta = metaRaw ? JSON.parse(metaRaw) : {};
    const parsed = IngestRequestSchema.safeParse({ meetingId, fileName: file.name, fileType: file.type, meta });

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid metadata", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    
    // Basic text extraction (would be replaced by pdf-parse etc in production)
    const rawText = buffer.toString("utf-8");

    await ingestDocument(parsed.data.meetingId, rawText, {
      sourceType: parsed.data.fileType.includes("text") ? "upload" : "other",
      ...parsed.data.meta
    });

    return NextResponse.json({ 
      success: true, 
      fileName: file.name, 
      meetingId: parsed.data.meetingId 
    });
  } catch (error) {
    console.error("[/api/ingest] Error:", error);
    return NextResponse.json(
      { error: "Document ingestion failed", message: String(error) },
      { status: 500 }
    );
  }
}
