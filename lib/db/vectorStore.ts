/**
 * lib/db/vectorStore.ts
 * 
 * Local dev: run `npx chromadb run` in a separate terminal.
 *
 * PER-MEETING COLLECTION ISOLATION STRATEGY:
 * We create a dedicated ChromaDB collection for EVERY meeting (e.g., "meeting_12345").
 * 
 * Why? 
 * 1. Prevents Cross-Contamination: We never want a strategic insight or finding from 
 *    the "Acme Corp" negotiation to leak into the "Globex" negotiation during retrieval. 
 *    Isolation at the database collection level mathematically guarantees this can't happen.
 * 2. Trivial Cleanup (Compliance/Privacy): When a meeting is over or a user deletes it, 
 *    we don't have to run expensive or risky "DELETE FROM... WHERE meetingId = X" queries. 
 *    We just drop the entire collection in one operation, ensuring complete data destruction.
 */

import { ChromaClient, Collection, type EmbeddingFunction, type Where } from "chromadb";
import type { DocumentChunk, DocumentChunkMetadata } from "@/types/chunk";
import { touchMeetingActivity } from "@/lib/privacy/activity";

let _client: ChromaClient | null = null;

/**
 * Connection settings from CHROMA_HOST / CHROMA_PORT. CHROMA_HOST may also be a
 * full URL (e.g. https://chroma.example.com), in which case its scheme and port win.
 */
export function chromaConnection(
  env: Record<string, string | undefined> = process.env
): { host: string; port: number; ssl: boolean } {
  const rawHost = env.CHROMA_HOST?.trim() || "localhost";
  const envPort = Number(env.CHROMA_PORT) || undefined;
  if (/^https?:\/\//i.test(rawHost)) {
    try {
      const url = new URL(rawHost);
      const ssl = url.protocol === "https:";
      return { host: url.hostname, port: Number(url.port) || envPort || (ssl ? 443 : 8000), ssl };
    } catch {
      // Fall through and treat it as a bare host name.
    }
  }
  return { host: rawHost, port: envPort ?? 8000, ssl: false };
}

function getClient(): ChromaClient {
  if (!_client) {
    _client = new ChromaClient(chromaConnection());
  }
  return _client;
}

/**
 * We always pass precomputed embeddings (lib/rag/embedder), so Chroma never needs its
 * own embedder. Without an explicit function chromadb v3 would dynamically import
 * @chroma-core/default-embed (not installed) and warn. getOrCreateCollection accepts
 * null; getCollection only takes a function, so it gets this stub, which refuses to embed.
 */
const NO_EMBEDDER: EmbeddingFunction = {
  name: "negotiationiq-precomputed",
  async generate() {
    throw new Error("Embeddings are computed by lib/rag/embedder and passed in explicitly.");
  },
};

/**
 * Creates or retrieves a ChromaDB collection scoped to a specific meeting.
 */
export async function getOrCreateCollection(meetingId: string): Promise<Collection> {
  const client = getClient();
  const name = `meeting_${meetingId}`;
  // Cosine distance suits sentence embeddings (MiniLM vectors are normalised).
  // The space is fixed at creation, so collections made before this change keep L2.
  return await client.getOrCreateCollection({
    name,
    configuration: { hnsw: { space: "cosine" } },
    embeddingFunction: null,
  });
}

/** The meeting's collection, or null when nothing has been stored for it yet. */
async function getExistingCollection(meetingId: string): Promise<Collection | null> {
  try {
    return await getClient().getCollection({ name: `meeting_${meetingId}`, embeddingFunction: NO_EMBEDDER });
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/**
 * Inserts chunks (with their embeddings) into the meeting's collection.
 */
export async function upsertChunks(meetingId: string, chunks: DocumentChunk[]): Promise<void> {
  if (chunks.length === 0) return;
  touchMeetingActivity(meetingId);
  
  const collection = await getOrCreateCollection(meetingId);
  
  await collection.upsert({
    ids: chunks.map(c => c.id),
    embeddings: chunks.map(c => c.embedding!), // Assumes embeddings are populated by embedder
    documents: chunks.map(c => c.text),
    // ChromaDB metadatas must be primitives (string, number, boolean)
    // We stringify arrays like entityIds so they can be stored.
    metadatas: chunks.map(c => {
      const meta: Record<string, string | number | boolean> = {
        sourceId: c.metadata.sourceId,
        sourceType: c.metadata.sourceType,
      };
      if (c.metadata.sourceDate) meta.sourceDate = c.metadata.sourceDate;
      // Uploaded documents carry their file name so retrieved excerpts can say where they came from.
      const filename = (c.metadata as StoredChunkMetadata).filename;
      if (typeof filename === "string" && filename) meta.filename = filename.slice(0, 255);
      if (c.metadata.entityIds && c.metadata.entityIds.length > 0) {
        meta.entityIds = JSON.stringify(c.metadata.entityIds);
      }
      return meta;
    }),
  });
}

/** Chunk metadata as stored: the domain metadata plus the uploaded file name, if any. */
export type StoredChunkMetadata = DocumentChunkMetadata & { filename?: string };

// Extend DocumentChunk with a score for retrieval results
export interface ScoredDocumentChunk extends DocumentChunk {
  metadata: StoredChunkMetadata;
  score: number;
}

/**
 * Similarity score in 0..1, higher is closer. Cosine distance is 1 - cosine
 * similarity; older L2 collections fall back to 1 / (1 + d).
 */
export function distanceToScore(distance: number, isCosine: boolean): number {
  if (isCosine) return Math.min(1, Math.max(0, 1 - distance));
  return 1 / (1 + distance);
}

/**
 * Performs similarity search, returning the topK most similar chunks.
 * `where` optionally filters on stored metadata (e.g. { sourceType: "upload" }).
 * A meeting with nothing stored yet returns [] without creating a collection.
 */
export async function queryChunks(
  meetingId: string, 
  queryEmbedding: number[], 
  topK: number = 10,
  where?: Where
): Promise<ScoredDocumentChunk[]> {
  const collection = await getExistingCollection(meetingId);
  if (!collection) return [];
  
  const results = await collection.query({
    queryEmbeddings: [queryEmbedding],
    nResults: topK,
    ...(where ? { where } : {}),
    include: ["documents", "metadatas", "distances"] as ("documents" | "metadatas" | "distances")[],
  });

  const ids = results.ids[0] ?? [];
  const documents = results.documents[0] ?? [];
  const distances = results.distances?.[0] ?? [];
  const metadatas = results.metadatas[0] ?? [];
  const isCosine = collection.configuration?.hnsw?.space === "cosine";

  return ids.map((id, i) => {
    const meta = metadatas[i] ?? {};
    
    // Reconstruct our typed DocumentChunkMetadata
    const parsedMetadata: StoredChunkMetadata = {
      sourceId: meta.sourceId as string,
      sourceType: meta.sourceType as DocumentChunkMetadata["sourceType"],
      sourceDate: meta.sourceDate as string | undefined,
      entityIds: meta.entityIds ? JSON.parse(meta.entityIds as string) : [],
    };
    if (typeof meta.filename === "string") parsedMetadata.filename = meta.filename;

    return {
      id,
      text: documents[i] ?? "",
      metadata: parsedMetadata,
      score: distanceToScore(distances[i] ?? 0, isCosine),
    };
  });
}

/**
 * Cleanup function for when a meeting is deleted.
 */
/**
 * Drops the meeting's collection. Resolves "deleted", or "not_found" when there was nothing to drop.
 * Any other failure (Chroma unreachable, server error) throws, so callers never report a delete
 * that didn't happen.
 */
export async function deleteMeetingCollection(meetingId: string): Promise<"deleted" | "not_found"> {
  const client = getClient();
  const name = `meeting_${meetingId}`;
  try {
    await client.deleteCollection({ name });
    return "deleted";
  } catch (error) {
    if (isNotFound(error)) return "not_found";
    throw error;
  }
}

/** True when the meeting's collection still exists. Throws if Chroma can't be reached. */
export async function meetingCollectionExists(meetingId: string): Promise<boolean> {
  try {
    await getClient().getCollection({ name: `meeting_${meetingId}` });
    return true;
  } catch (error) {
    if (isNotFound(error)) return false;
    throw error;
  }
}

/** Meeting ids of every per-meeting collection in Chroma. */
export async function listMeetingCollectionIds(): Promise<string[]> {
  const client = getClient();
  const ids: string[] = [];
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const page = await client.listCollections({ limit: pageSize, offset });
    for (const collection of page) {
      if (collection.name.startsWith("meeting_")) ids.push(collection.name.slice("meeting_".length));
    }
    if (page.length < pageSize) return ids;
  }
}

function isNotFound(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  // Older Chroma servers answer a missing collection with a 400/500 whose message says so.
  return error.name === "ChromaNotFoundError" || /does not exist|not found/i.test(error.message);
}
