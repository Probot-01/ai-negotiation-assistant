/**
 * lib/rag/retrieve.ts
 *
 * The unified RAG pipeline.
 * Ties together chunking, embedding, vector storage, and cross-encoder reranking.
 */

import { embedQuery, embedChunks } from "./embedder";
import { getOrCreateCollection, queryChunks, upsertChunks } from "@/lib/db/vectorStore";
import { rerankChunks } from "./reranker";
import { chunkBySemanticBreaks, stableId, type ChunkerMetadataInput } from "./chunker";
import type { DocumentChunk } from "@/types/chunk";
import { assertMeetingNotDeleted } from "@/lib/privacy/tombstones";

export interface RetrieveOptions {
  topK?: number;
  rerank?: boolean;
}

/**
 * retrieveContext
 *
 * Full retrieval pipeline:
 * 1. Embed query
 * 2. Fetch topK broad candidates via vector similarity
 * 3. (Optional) Precision rerank top candidates using cross-encoder
 */
export async function retrieveContext(
  meetingId: string,
  query: string,
  options: RetrieveOptions = {}
): Promise<DocumentChunk[]> {
  const { topK = 10, rerank = true } = options;

  // 1. Embed the query
  const queryVector = await embedQuery(query);

  // 2. Query the vector store for candidates in the isolated meeting collection
  const candidates = await queryChunks(meetingId, queryVector, topK);

  // 3. Rerank if requested
  if (rerank && candidates.length > 0) {
    // Return the absolute best 5 after reranking the top 10
    return await rerankChunks(query, candidates, 5);
  }

  // If no reranking, just return the candidates (already sorted by vector distance)
  return candidates;
}

/**
 * ingestDocument
 *
 * Full ingestion pipeline:
 * 1. Chunk by semantic breaks
 * 2. Embed chunks
 * 3. Upsert to vector store
 *
 * Chunk ids are derived from the meeting, the sourceId and the chunk's position, so ingesting
 * the same source again overwrites its chunks instead of adding copies. Without a sourceId the
 * content itself identifies the source. For a source whose text changes (a regenerated recap),
 * pass a fixed sourceId and replaceSource, so chunks left over from a longer earlier version
 * are removed too.
 * Throws MeetingDeletedError for a deleted meeting, so a late ingest can't recreate its index.
 */
export async function ingestDocument(
  meetingId: string,
  text: string,
  metadata: Omit<ChunkerMetadataInput, "sourceId"> & { sourceId?: string },
  { replaceSource = false }: { replaceSource?: boolean } = {}
): Promise<number> {
  assertMeetingNotDeleted(meetingId);
  const sourceId = metadata.sourceId ?? stableId(meetingId, metadata.sourceType, text);

  // 1. Chunk
  const chunks = chunkBySemanticBreaks(text, { ...metadata, sourceId }, meetingId);

  // 2. Embed
  const embeddedChunks = await embedChunks(chunks);

  // 3. Store (checked again: the meeting may have been deleted while embedding)
  assertMeetingNotDeleted(meetingId);
  await upsertChunks(meetingId, embeddedChunks);

  if (replaceSource) await removeStaleChunks(meetingId, sourceId, chunks);

  return chunks.length;
}

/** Drops chunks of this source that the latest ingest didn't overwrite. Best effort. */
async function removeStaleChunks(meetingId: string, sourceId: string, chunks: DocumentChunk[]): Promise<void> {
  try {
    const collection = await getOrCreateCollection(meetingId);
    const current = new Set(chunks.map(c => c.id));
    const { ids } = await collection.get({ where: { sourceId }, include: [] });
    const stale = ids.filter(id => !current.has(id));
    if (stale.length > 0) await collection.delete({ ids: stale });
  } catch (error) {
    console.warn(`[ingest] Could not remove stale chunks of ${sourceId} (non-fatal):`, error);
  }
}
