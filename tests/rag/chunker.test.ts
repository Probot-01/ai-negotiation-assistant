import { describe, expect, it } from "vitest";
import { chunkBySemanticBreaks, chunkDocument } from "@/lib/rag/chunker";

const meta = { sourceId: "src-1", sourceType: "upload" as const };
const sentence = (i: number) => `Sentence number ${i} talks about pricing tiers and renewal terms for the contract.`;
const words = (text: string) => text.trim().split(/\s+/).length;

describe("chunkDocument", () => {
  it("keeps short text in one chunk with the source metadata", () => {
    const chunks = chunkDocument("Short text. Another sentence.", meta);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toBe("Short text. Another sentence.");
    expect(chunks[0].metadata).toEqual({ ...meta, entityIds: [] });
    expect(chunks[0].id).toMatch(/^[0-9a-f]{32}$/);
  });

  it("splits long text near 300 tokens and overlaps the last two sentences", () => {
    const text = Array.from({ length: 60 }, (_, i) => sentence(i)).join(" ");
    const chunks = chunkDocument(text, meta);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      // ~1.3 tokens per word, so 300 tokens is about 230 words (one extra sentence of slack).
      expect(words(chunk.text) * 1.3).toBeLessThanOrEqual(300 + 20);
    }
    // Each chunk starts with the last two sentences of the previous one.
    for (let i = 1; i < chunks.length; i++) {
      const prevSentences = chunks[i - 1].text.split(/(?<=\.)\s+/);
      expect(chunks[i].text.startsWith(prevSentences.slice(-2).join(" "))).toBe(true);
    }
    // Nothing is lost.
    for (let i = 0; i < 60; i++) {
      expect(chunks.some((c) => c.text.includes(sentence(i)))).toBe(true);
    }
  });

  it("does not split after common abbreviations", () => {
    const chunks = chunkDocument("We met Dr. Smith from Acme Inc. today. Prices rose.", meta);
    expect(chunks[0].text).toBe("We met Dr. Smith from Acme Inc. today. Prices rose.");
  });

  it("returns nothing for empty text", () => {
    expect(chunkDocument("", meta)).toEqual([]);
  });

  it("gives every chunk a unique id", () => {
    const chunks = chunkDocument(Array.from({ length: 80 }, (_, i) => sentence(i)).join(" "), meta);
    expect(new Set(chunks.map((c) => c.id)).size).toBe(chunks.length);
  });

  it("gives the same ids when the same text is chunked again, and different ids for another meeting or source", () => {
    const text = Array.from({ length: 80 }, (_, i) => sentence(i)).join(" ");
    const ids = chunkDocument(text, meta, "m-1").map((c) => c.id);
    expect(chunkDocument(text, meta, "m-1").map((c) => c.id)).toEqual(ids);
    expect(chunkDocument(text, meta, "m-2").map((c) => c.id)).not.toContain(ids[0]);
    expect(chunkDocument(text, { ...meta, sourceId: "src-2" }, "m-1").map((c) => c.id)).not.toContain(ids[0]);
  });

  it("splits text without punctuation by length at word boundaries", () => {
    const tokens = Array.from({ length: 1000 }, (_, i) => `cell${i}`);
    const chunks = chunkDocument(tokens.join(" "), meta);
    expect(chunks.length).toBeGreaterThanOrEqual(4);
    for (const chunk of chunks) expect(words(chunk.text) * 1.3).toBeLessThanOrEqual(300);
    expect(chunks.flatMap((c) => c.text.split(" "))).toEqual(tokens);
  });

  it("does not overlap so much that a chunk goes over the target", () => {
    const longSentence = (i: number) => `Clause ${i} ` + "term ".repeat(150).trim() + ".";
    const chunks = chunkDocument(Array.from({ length: 6 }, (_, i) => longSentence(i)).join(" "), meta);
    for (const chunk of chunks) expect(words(chunk.text) * 1.3).toBeLessThanOrEqual(300);
  });
});

describe("chunkBySemanticBreaks", () => {
  it("groups whole paragraphs and never splits one", () => {
    const paragraphs = Array.from({ length: 12 }, (_, i) => `Paragraph ${i}. ` + "detail ".repeat(40).trim());
    const chunks = chunkBySemanticBreaks(paragraphs.join("\n\n"), meta);
    expect(chunks.length).toBeGreaterThan(1);
    const rejoined = chunks.flatMap((c) => c.text.split("\n\n"));
    expect(rejoined).toEqual(paragraphs);
  });

  it("splits a paragraph over the target, even with no punctuation (tables, OCR)", () => {
    const table = Array.from({ length: 200 }, (_, i) => `row${i} 10 20 30`).join(" ");
    const text = ["Intro paragraph.", table, "Closing paragraph."].join("\n\n");
    const chunks = chunkBySemanticBreaks(text, meta, "m-1");
    expect(chunks.length).toBeGreaterThan(3);
    for (const chunk of chunks) expect(words(chunk.text) * 1.3).toBeLessThanOrEqual(300);
    expect(chunks.map((c) => c.text).join(" ").split(/\s+/)).toEqual(text.split(/\s+/));
    expect(chunkBySemanticBreaks(text, meta, "m-1").map((c) => c.id)).toEqual(chunks.map((c) => c.id));
  });

  it("falls back to sentence chunking without paragraph breaks", () => {
    const text = "One sentence. Two sentence.";
    expect(chunkBySemanticBreaks(text, meta).map((c) => c.text)).toEqual(chunkDocument(text, meta).map((c) => c.text));
  });
});
