import { z } from "zod";

// ─── Document Ingestion ───────────────────────────────────────────────────────

export const IngestRequestSchema = z.object({
  meetingId: z.string().min(1),
  fileName: z.string().min(1),
  fileType: z.string().min(1),
  meta: z.record(z.string(), z.unknown()).optional(),
});

export type IngestRequest = z.infer<typeof IngestRequestSchema>;

export interface IngestResult {
  documentId: string;
  fileName: string;
  chunkCount: number;
  embeddingCount: number;
  collectionName: string;
  ingestedAt: string;
}

// ─── Chunks (RAG pipeline internal type) ─────────────────────────────────────
// Named RagChunk to avoid conflict with the domain-level DocumentChunk in chunk.ts

export interface RagChunk {
  id: string;
  documentId: string;
  content: string;
  chunkIndex: number;
  metadata: RagChunkMetadata;
}

export interface RagChunkMetadata {
  fileName: string;
  fileType: string;
  pageNumber?: number;
  section?: string;
  [key: string]: unknown;
}

// ─── Retrieval ────────────────────────────────────────────────────────────────

export interface RetrievalQuery {
  query: string;
  meetingId: string;
  topK?: number;
  scoreThreshold?: number;
}

export interface RetrievalResult {
  chunks: RetrievedChunk[];
  query: string;
}

export interface RetrievedChunk {
  id: string;
  content: string;
  score: number;
  metadata: RagChunkMetadata;
}

// ─── Vector Store ─────────────────────────────────────────────────────────────

export interface VectorStoreConfig {
  host: string;
  port: number;
  collectionName: string;
  embeddingDimension: number;
}

export interface EmbeddingVector {
  id: string;
  vector: number[];
  document: string;
  metadata: Record<string, unknown>;
}
