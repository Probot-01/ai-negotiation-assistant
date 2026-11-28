// Server-only library module (no 'use server': that would expose every export as a callable server action).

// [OPENAI - RESTORE LATER]
// import OpenAI from "openai";
// const EMBEDDING_MODEL = "text-embedding-3-small";
// const BATCH_SIZE = 100; // OpenAI embedding API batch limit
// const MAX_RETRIES = 3;
// 
// let _openai: OpenAI | null = null;
// 
// function getOpenAIClient(): OpenAI {
//   if (!_openai) {
//     _openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
//   }
//   return _openai;
// }

// [LOCAL EMBEDDING - TEMPORARY]
import { pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import type { DocumentChunk } from '@/types/chunk';

// Small enough that padding every text to the longest in the batch stays cheap.
const BATCH_SIZE = 32;

let _embedder: FeatureExtractionPipeline | null = null;
async function getEmbedder(): Promise<FeatureExtractionPipeline> {
  if (!_embedder) {
    _embedder = (await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', { dtype: 'q8' })) as FeatureExtractionPipeline;
  }
  return _embedder;
}

/**
 * Helper with exponential backoff for a single batch
 */
async function embedBatchWithRetry(texts: string[]): Promise<number[][]> {
  // [OPENAI - RESTORE LATER]
  // const client = getOpenAIClient();
  // try {
  //   const response = await client.embeddings.create({
  //     model: EMBEDDING_MODEL,
  //     input: texts,
  //   });
  //   return response.data.map(d => d.embedding);
  // } catch (error) {
  //   if (attempt > MAX_RETRIES) {
  //     throw new Error(`Embedding failed after ${MAX_RETRIES} attempts: ${String(error)}`);
  //   }
  //   const waitMs = Math.pow(2, attempt - 1) * 1000;
  //   await new Promise(resolve => setTimeout(resolve, waitMs));
  //   return embedBatchWithRetry(texts, attempt + 1);
  // }

  // [LOCAL EMBEDDING - TEMPORARY]
  if (texts.length === 0) return [];
  const embedder = await getEmbedder();
  // One forward pass for the whole batch: the output is a [texts.length, dim] tensor,
  // flattened row by row, so row i is the embedding of texts[i].
  const output = await embedder(texts, { pooling: 'mean', normalize: true });
  const dim = output.dims[output.dims.length - 1];
  const data = output.data as Float32Array;
  const results: number[][] = [];
  for (let i = 0; i < texts.length; i++) {
    results.push(Array.from(data.subarray(i * dim, (i + 1) * dim)));
  }
  return results;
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
  // [OPENAI - RESTORE LATER]
  // const client = getOpenAIClient();
  // const response = await client.embeddings.create({
  //   model: EMBEDDING_MODEL,
  //   input: [query],
  // });
  // return response.data[0].embedding;

  // [LOCAL EMBEDDING - TEMPORARY]
  const embedder = await getEmbedder();
  const output = await embedder(query, { pooling: 'mean', normalize: true });
  return Array.from(output.data) as number[];
}
