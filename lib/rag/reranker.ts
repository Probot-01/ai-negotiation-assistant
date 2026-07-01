/**
 * lib/rag/reranker.ts
 *
 * PROTOTYPE RERANKER
 * 
 * In production at scale, this should be replaced with a dedicated cross-encoder 
 * model (like the Cohere Rerank API or a self-hosted cross-encoder model) for 
 * cost and latency reasons. Using Claude as a reranker is a reasonable shortcut 
 * for a prototype, but it becomes expensive and slow at high query volumes.
 */

// [ANTHROPIC - RESTORE LATER]
// import Anthropic from "@anthropic-ai/sdk";
// let _client: Anthropic | null = null;
// function getAnthropicClient(): Anthropic {
//   if (!_client) {
//     _client = new Anthropic({
//       apiKey: process.env.ANTHROPIC_API_KEY,
//     });
//   }
//   return _client;
// }

// [GROQ - TEMPORARY]
import groq, { groqWithRetry } from '@/lib/groqClient'

/**
 * rerankChunks
 * 
 * Re-evaluates and reorders a broad set of candidate chunks retrieved via 
 * vector search to find the most contextually relevant chunks for the query.
 * 
 * @param query The user's query string
 * @param chunks The candidate chunks (usually top 10 from ChromaDB)
 * @param topN How many chunks to return after reranking (default: 5)
 */
export async function rerankChunks(
  query: string,
  chunks: DocumentChunk[],
  topN: number = 5
): Promise<DocumentChunk[]> {
  // If we don't have enough chunks to bother reranking, just slice and return
  if (chunks.length <= topN) {
    return chunks.slice(0, topN);
  }

  // [ANTHROPIC - RESTORE LATER]
  // const client = getAnthropicClient();

  // Prepare the numbered list of passages
  const passagesText = chunks
    .map((chunk, index) => `Passage ${index}:\n${chunk.text}`)
    .join("\n\n");

  const prompt = `
Given this query: "${query}"

rank these passages by relevance from most to least relevant. Return ONLY a JSON array of the passage numbers in order, most relevant first. Consider not just keyword overlap but whether the passage actually helps answer or inform the query.

${passagesText}
`.trim();

  try {
    // [ANTHROPIC - RESTORE LATER]
    // const response = await client.messages.create({
    //   model: "claude-3-5-sonnet-20241022", 
    //   max_tokens: 150,
    //   temperature: 0,
    //   messages: [{ role: "user", content: prompt }],
    // });
    // const rawText = response.content
    //   .filter((b) => b.type === "text")
    //   .map((b) => (b as { type: "text"; text: string }).text)
    //   .join("");

    // [GROQ - TEMPORARY] with retry
    const response = await groqWithRetry({
      model: 'llama-3.3-70b-versatile',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 150,
      temperature: 0,
    });
    const rawText = response.choices[0].message.content || "";

    // Extract the JSON array
    const jsonMatch = rawText.match(/\[[\s\S]*\]/);
    if (!jsonMatch) {
      throw new Error("No JSON array found in response");
    }

    const rankingIndices: number[] = JSON.parse(jsonMatch[0]);

    if (!Array.isArray(rankingIndices)) {
      throw new Error("Parsed output is not an array");
    }

    // Map the indices back to the chunks
    const reranked: DocumentChunk[] = [];
    for (const index of rankingIndices) {
      if (chunks[index] !== undefined && !reranked.includes(chunks[index])) {
        reranked.push(chunks[index]);
      }
    }

    // Append any chunks that Claude forgot to rank, just in case
    for (const chunk of chunks) {
      if (!reranked.includes(chunk)) {
        reranked.push(chunk);
      }
    }

    return reranked.slice(0, topN);
  } catch (error) {
    console.warn("[Reranker] Reranking failed, falling back to vector search order:", error);
    // Fallback: just return the top N from the original vector search
    return chunks.slice(0, topN);
  }
}
