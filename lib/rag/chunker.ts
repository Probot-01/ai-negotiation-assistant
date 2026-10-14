import { createHash } from "crypto";
import type { DocumentChunk, DocumentChunkMetadata } from "@/types/chunk";

export type ChunkerMetadataInput = {
  sourceId: string;
  sourceType: DocumentChunkMetadata["sourceType"];
  sourceDate?: string;
};

const TARGET_TOKENS = 300;
/** About TARGET_TOKENS at ~1.3 tokens per word. */
const MAX_WORDS_PER_PIECE = Math.floor(TARGET_TOKENS / 1.3);
/** A single "word" longer than this (a URL, base64, OCR junk) is cut by characters. */
const MAX_WORD_CHARS = 2000;

/** Short sha256 hex of the parts, used for chunk and source ids that are the same on every ingest. */
export function stableId(...parts: (string | number)[]): string {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 32);
}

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
 * Cuts text that is over the token target into pieces of at most MAX_WORDS_PER_PIECE words,
 * at word boundaries. The fallback for text the sentence splitter can't break up: tables, OCR
 * output and transcripts without punctuation.
 */
function splitByLength(text: string): string[] {
  if (countTokensApprox(text) <= TARGET_TOKENS) return [text];
  const words: string[] = [];
  for (const word of text.trim().split(/\s+/)) {
    for (let i = 0; i < word.length; i += MAX_WORD_CHARS) words.push(word.slice(i, i + MAX_WORD_CHARS));
  }
  const pieces: string[] = [];
  for (let i = 0; i < words.length; i += MAX_WORDS_PER_PIECE) {
    pieces.push(words.slice(i, i + MAX_WORDS_PER_PIECE).join(" "));
  }
  return pieces;
}

/** Numbers the chunk texts; the id depends only on meeting, source and position. */
function toChunks(texts: string[], metadata: ChunkerMetadataInput, meetingId: string): DocumentChunk[] {
  return texts.map((text, index) => ({
    id: stableId(meetingId, metadata.sourceId, index),
    text,
    metadata: { ...metadata, entityIds: [] },
  }));
}

/** Groups sentences into overlapping chunk texts (see chunkDocument). */
function sentenceChunkTexts(text: string): string[] {
  const sentences = splitIntoSentences(text).flatMap(splitByLength);
  const texts: string[] = [];

  let currentChunkSentences: string[] = [];
  let currentTokens = 0;

  for (let i = 0; i < sentences.length; i++) {
    const sentence = sentences[i];
    const tokens = countTokensApprox(sentence);
    
    if (currentTokens + tokens > TARGET_TOKENS && currentChunkSentences.length > 0) {
      // Finalize current chunk
      texts.push(currentChunkSentences.join(" "));
      
      // Start new chunk with overlap of up to the last 2 sentences, as long as they still fit
      let overlap: string[] = [];
      for (let k = currentChunkSentences.length - 1; k >= 0 && overlap.length < 2; k--) {
        const candidate = [currentChunkSentences[k], ...overlap];
        if (countTokensApprox(candidate.join(" ")) + tokens > TARGET_TOKENS) break;
        overlap = candidate;
      }
      currentChunkSentences = [...overlap, sentence];
      currentTokens = countTokensApprox(currentChunkSentences.join(" "));
    } else {
      currentChunkSentences.push(sentence);
      currentTokens += tokens;
    }
  }

  // Push remaining sentences as the final chunk
  if (currentChunkSentences.length > 0) {
    texts.push(currentChunkSentences.join(" "));
  }

  return texts;
}

/**
 * chunkDocument
 *
 * Splits text into overlapping chunks based on a target token limit (~300 tokens).
 * A sentence over the limit (or text with no punctuation at all) is cut at word boundaries.
 * 
 * WHY OVERLAP MATTERS:
 * If a critical fact or context is split exactly at a chunk boundary, it becomes unfindable.
 * By overlapping (e.g., including the last 2 sentences of the previous chunk in the next),
 * we ensure that references (like pronouns) and contextual setups are preserved,
 * making the chunk retrievable even if the user's query bridges that boundary.
 *
 * Chunk ids are a hash of meetingId, sourceId and position, so re-chunking the same source
 * gives the same ids and an upsert overwrites instead of duplicating.
 */
export function chunkDocument(text: string, metadata: ChunkerMetadataInput, meetingId = ""): DocumentChunk[] {
  return toChunks(sentenceChunkTexts(text), metadata, meetingId);
}

/**
 * chunkBySemanticBreaks
 *
 * Splits text by paragraphs and groups them up to the target token limit.
 * Falls back to sliding window sentence chunking if there are no clear paragraphs,
 * and for any single paragraph over the limit.
 * 
 * WHY SEMANTIC BREAKS ARE BETTER THAN FIXED-SIZE CHUNKS:
 * A fixed-size chunk might straddle two completely different topics. When embedded,
 * the resulting vector is a "blurry" average of both topics, which won't strongly match
 * a query for either one. Breaking at natural semantic boundaries (like paragraphs) ensures
 * each chunk is highly focused on a single topic, yielding a sharper, more accurate embedding.
 */
export function chunkBySemanticBreaks(text: string, metadata: ChunkerMetadataInput, meetingId = ""): DocumentChunk[] {
  const paragraphs = text.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  
  // If there are no clear paragraph breaks, fallback to sliding window
  if (paragraphs.length <= 1) {
    return chunkDocument(text, metadata, meetingId);
  }

  const texts: string[] = [];
  
  let currentGroup: string[] = [];
  let currentTokens = 0;

  const flush = () => {
    if (currentGroup.length > 0) texts.push(currentGroup.join("\n\n"));
    currentGroup = [];
    currentTokens = 0;
  };

  for (const para of paragraphs) {
    const tokens = countTokensApprox(para);

    if (tokens > TARGET_TOKENS) {
      // Too big to group: chunk it on its own by sentences, or by length without them.
      flush();
      texts.push(...sentenceChunkTexts(para));
    } else if (currentTokens + tokens > TARGET_TOKENS && currentGroup.length > 0) {
      flush();
      currentGroup = [para];
      currentTokens = tokens;
    } else {
      currentGroup.push(para);
      currentTokens += tokens;
    }
  }

  flush();

  return toChunks(texts, metadata, meetingId);
}
