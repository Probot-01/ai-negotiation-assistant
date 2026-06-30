import OpenAI from "openai";
import type { DocumentChunk } from "@/types/chunk";

/**
 * Embedder
 *
 * Converts document chunks into dense vector embeddings using
 * OpenAI text-embedding-3-small (1536 dimensions, best cost/quality ratio).
 *
 * CRITICAL RULE:
 * We use the EXACT SAME embedding model ("text-embedding-3-small") for both
 * documents (indexing time) and queries (retrieval time).
 * 
 * Why? If you embed documents with one model and queries with another, the 
 * resulting vectors live in completely different "meaning spaces". It's like 
 * writing the document coordinates on a map of Earth, and the query coordinates 
 * on a map of Mars — similarity search becomes meaningless and will return garbage.
 */

const EMBEDDING_MODEL = "text-embedding-3-small";
const BATCH_SIZE = 100; // OpenAI embedding API batch limit
const MAX_RETRIES = 3;

let _openai: OpenAI | null = null;

function getOpenAIClient(): OpenAI {
  if (!_openai) {
    _openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return _openai;
}

/**
 * Helper with exponential backoff for a single batch
 */
async function embedBatchWithRetry(texts: string[], attempt = 1): Promise<number[][]> {
  const client = getOpenAIClient();
  try {
    const response = await client.embeddings.create({
      model: EMBEDDING_MODEL,
      input: texts,
    });
    // Return embeddings in the same order as input
    return response.data.map(d => d.embedding);
  } catch (error) {
    if (attempt > MAX_RETRIES) {
      throw new Error(`Embedding failed after ${MAX_RETRIES} attempts: ${String(error)}`);
    }
    // Exponential backoff: 1s, 2s, 4s...
    const waitMs = Math.pow(2, attempt - 1) * 1000;
    await new Promise(resolve => setTimeout(resolve, waitMs));
    return embedBatchWithRetry(texts, attempt + 1);
  }
}

/**
 * Embed an array of document chunks.
 * Batches requests to stay within API limits and uses exponential backoff.
 */
export async function embedChunks(chunks: DocumentChunk[]): Promise<DocumentChunk[]> {
  const results: DocumentChunk[] = [];

  for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
    const batch = chunks.slice(i, i + BATCH_SIZE);
    const texts = batch.map((c) => c.text);

    const embeddings = await embedBatchWithRetry(texts);

    for (let j = 0; j < batch.length; j++) {
      results.push({
        ...batch[j],
        embedding: embeddings[j],
      });
    }
  }

  return results;
}

/**
 * Embed a single query string for retrieval.
 */
export async function embedQuery(query: string): Promise<number[]> {
  const client = getOpenAIClient();
  const response = await client.embeddings.create({
    model: EMBEDDING_MODEL,
    input: [query],
  });
  return response.data[0].embedding;
}
