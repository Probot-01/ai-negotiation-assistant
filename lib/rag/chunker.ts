import { randomUUID } from "crypto";
import type { DocumentChunk, DocumentChunkMetadata } from "@/types/chunk";

export type ChunkerMetadataInput = {
  sourceId: string;
  sourceType: DocumentChunkMetadata["sourceType"];
  sourceDate?: string;
};

/**
 * Approximates token count by counting words and multiplying by 1.3
 */
function countTokensApprox(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.ceil(words * 1.3);
}

/**
 * Splits text into sentences using a regex that avoids splitting on common abbreviations.
 */
function splitIntoSentences(text: string): string[] {
  const sentences: string[] = [];
  let currentSentence = "";
  
  // Split on sentence boundaries, keeping the delimiter
  const tokens = text.split(/([.!?]+[\s\n]+)/);
  
  for (let i = 0; i < tokens.length; i += 2) {
    const part = tokens[i];
    const delim = tokens[i + 1] || "";
    
    currentSentence += part + delim;
    
    // Check if the end of currentSentence is a known abbreviation
    const isAbbreviation = /\b(Mr|Mrs|Ms|Dr|Prof|Inc|Ltd|Co|St|vs)\.\s*$/i.test(currentSentence);
    
    if (!isAbbreviation && delim) {
      sentences.push(currentSentence.trim());
      currentSentence = "";
    }
  }
  
  if (currentSentence.trim()) {
    sentences.push(currentSentence.trim());
  }
  
  return sentences;
}

/**
 * chunkDocument
 *
 * Splits text into overlapping chunks based on a target token limit (~300 tokens).
 * 
 * WHY OVERLAP MATTERS:
 * If a critical fact or context is split exactly at a chunk boundary, it becomes unfindable.
 * By overlapping (e.g., including the last 2 sentences of the previous chunk in the next),
 * we ensure that references (like pronouns) and contextual setups are preserved,
 * making the chunk retrievable even if the user's query bridges that boundary.
 */
export function chunkDocument(text: string, metadata: ChunkerMetadataInput): DocumentChunk[] {
  const sentences = splitIntoSentences(text);
  const chunks: DocumentChunk[] = [];
  const TARGET_TOKENS = 300;
  
  let currentChunkSentences: string[] = [];
  let currentTokens = 0;

  for (let i = 0; i < sentences.length; i++) {
    const sentence = sentences[i];
    const tokens = countTokensApprox(sentence);
    
    if (currentTokens + tokens > TARGET_TOKENS && currentChunkSentences.length > 0) {
      // Finalize current chunk
      chunks.push({
        id: randomUUID(),
        text: currentChunkSentences.join(" "),
        metadata: { ...metadata, entityIds: [] },
      });
      
      // Start new chunk with overlap of up to the last 2 sentences
      const overlapCount = Math.min(2, currentChunkSentences.length);
      currentChunkSentences = currentChunkSentences.slice(-overlapCount);
      currentChunkSentences.push(sentence);
      currentTokens = countTokensApprox(currentChunkSentences.join(" "));
    } else {
      currentChunkSentences.push(sentence);
      currentTokens += tokens;
    }
  }

  // Push remaining sentences as the final chunk
  if (currentChunkSentences.length > 0) {
    chunks.push({
      id: randomUUID(),
      text: currentChunkSentences.join(" "),
      metadata: { ...metadata, entityIds: [] },
    });
  }

  return chunks;
}

/**
 * chunkBySemanticBreaks
 *
 * Splits text by paragraphs and groups them up to the target token limit.
 * Falls back to sliding window sentence chunking if there are no clear paragraphs.
 * 
 * WHY SEMANTIC BREAKS ARE BETTER THAN FIXED-SIZE CHUNKS:
 * A fixed-size chunk might straddle two completely different topics. When embedded,
 * the resulting vector is a "blurry" average of both topics, which won't strongly match
 * a query for either one. Breaking at natural semantic boundaries (like paragraphs) ensures
 * each chunk is highly focused on a single topic, yielding a sharper, more accurate embedding.
 */
export function chunkBySemanticBreaks(text: string, metadata: ChunkerMetadataInput): DocumentChunk[] {
  const paragraphs = text.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  
  // If there are no clear paragraph breaks, fallback to sliding window
  if (paragraphs.length <= 1) {
    return chunkDocument(text, metadata);
  }

  const chunks: DocumentChunk[] = [];
  const TARGET_TOKENS = 300;
  
  let currentGroup: string[] = [];
  let currentTokens = 0;

  for (const para of paragraphs) {
    const tokens = countTokensApprox(para);
    
    if (currentTokens + tokens > TARGET_TOKENS && currentGroup.length > 0) {
      chunks.push({
        id: randomUUID(),
        text: currentGroup.join("\n\n"),
        metadata: { ...metadata, entityIds: [] },
      });
      currentGroup = [para];
      currentTokens = tokens;
    } else {
      currentGroup.push(para);
      currentTokens += tokens;
    }
  }

  if (currentGroup.length > 0) {
    chunks.push({
      id: randomUUID(),
      text: currentGroup.join("\n\n"),
      metadata: { ...metadata, entityIds: [] },
    });
  }

  return chunks;
}
