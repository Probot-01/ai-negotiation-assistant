/**
 * lib/rag/retrieve.ts
 *
 * The unified RAG pipeline.
 * Ties together chunking, embedding, vector storage, and cross-encoder reranking.
 */

import { embedQuery, embedChunks } from "./embedder";
import { queryChunks, upsertChunks } from "@/lib/db/vectorStore";
import { rerankChunks } from "./reranker";
import { chunkBySemanticBreaks, type ChunkerMetadataInput } from "./chunker";
import type { DocumentChunk } from "@/types/chunk";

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
 */
export async function ingestDocument(
  meetingId: string,
  text: string,
  metadata: Omit<ChunkerMetadataInput, "sourceId"> & { sourceId?: string }
): Promise<number> {
  // Ensure we have a sourceId
  const sourceId = metadata.sourceId ?? crypto.randomUUID();
  
  // 1. Chunk
  const chunks = chunkBySemanticBreaks(text, { ...metadata, sourceId });

  // 2. Embed
  const embeddedChunks = await embedChunks(chunks);

  // 3. Store
  await upsertChunks(meetingId, embeddedChunks);

  return chunks.length;
}
