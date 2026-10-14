import { NextRequest, NextResponse } from "next/server";
import { ingestDocument } from "@/lib/rag/retrieve";
import { stableId } from "@/lib/rag/chunker";
import { extractEntities } from "@/lib/rag/entityExtractor";
import { addEntities } from "@/lib/db/knowledgeGraph";
import { IngestPayloadSchema } from "@/lib/validation/schemas";
import { withMeeting } from "@/lib/observability/usage";
import { logger } from "@/lib/observability/logger";

export const runtime = "nodejs";
export const maxDuration = 120;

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
    // Derived from the content, so uploading the same document again overwrites its chunks.
    const sourceId = stableId(meetingId, sourceType, text);

    // Run RAG chunking and Knowledge Graph extraction in parallel
    const [chunksCreated, entitiesFound] = await withMeeting(meetingId, () => Promise.all([
      // 1. Core RAG pipeline (chunk + embed + store)
      // sourceId and sourceType go last so client metadata can never override them.
      ingestDocument(meetingId, text, {
        ...sourceMetadata,
        sourceId,
        sourceType,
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
          logger.warn("ingest.entities_failed", { meetingId, error });
          // Return 0 entities found rather than throwing, to allow the primary RAG ingestion to succeed.
          return 0; 
        }
      })()
    ]));

    return NextResponse.json({
      success: true,
      chunksCreated,
      entitiesFound,
    });
  } catch (error) {
    logger.error("ingest.failed", { error });
    return NextResponse.json(
      { error: "Document ingestion failed" },
      { status: 500 }
    );
  }
}
