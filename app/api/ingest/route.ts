import { NextRequest, NextResponse } from "next/server";
import { ingestDocument } from "@/lib/rag/retrieve";
import { extractEntities } from "@/lib/rag/entityExtractor";
import { addEntities } from "@/lib/db/knowledgeGraph";
import { z } from "zod";

export const runtime = "nodejs";
export const maxDuration = 120;

const IngestPayloadSchema = z.object({
  meetingId: z.string().min(1),
  text: z.string().min(1),
  sourceType: z.enum(["research", "upload", "transcript"]),
  sourceMetadata: z.record(z.string(), z.unknown()).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = IngestPayloadSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { meetingId, text, sourceType, sourceMetadata } = parsed.data;
    const sourceId = crypto.randomUUID();

    // Run RAG chunking and Knowledge Graph extraction in parallel
    const [chunksCreated, entitiesFound] = await Promise.all([
      // 1. Core RAG pipeline (chunk + embed + store)
      ingestDocument(meetingId, text, {
        sourceId,
        sourceType,
        ...sourceMetadata,
      }),
      
      // 2. Knowledge Graph enhancement
      (async () => {
        try {
          const entities = await extractEntities(text, sourceId);
          if (entities.length > 0) {
            addEntities(meetingId, entities);
          }
          return entities.length;
        } catch (error) {
          console.warn("[KG Ingestion Error] Failed to extract or add entities. Proceeding without KG enhancement.", error);
          // Return 0 entities found rather than throwing, to allow the primary RAG ingestion to succeed.
          return 0; 
        }
      })()
    ]);

    return NextResponse.json({
      success: true,
      chunksCreated,
      entitiesFound,
    });
  } catch (error) {
    console.error("[/api/ingest] Error:", error);
    return NextResponse.json(
      { error: "Document ingestion failed", message: String(error) },
      { status: 500 }
    );
  }
}
