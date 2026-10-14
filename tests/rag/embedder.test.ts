import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentChunk } from "@/types/chunk";

const xenova = vi.hoisted(() => ({ extractor: vi.fn() }));

vi.mock("@xenova/transformers", () => ({
  pipeline: vi.fn(async () => xenova.extractor),
}));

import { embedChunks, embedQuery } from "@/lib/rag/embedder";

const DIM = 3;

/** Fake feature extractor: each text's vector is [len, len + 0.5, index-in-batch]. */
function fakeExtract(input: string | string[]) {
  const texts = Array.isArray(input) ? input : [input];
  const data = new Float32Array(texts.length * DIM);
  texts.forEach((t, i) => data.set([t.length, t.length + 0.5, i], i * DIM));
  return Promise.resolve({ data, dims: Array.isArray(input) ? [texts.length, DIM] : [1, DIM] });
}

function chunk(i: number, text: string): DocumentChunk {
  return { id: `c${i}`, text, metadata: { sourceId: "s", sourceType: "upload", entityIds: [] } };
}

beforeEach(() => {
  xenova.extractor.mockReset().mockImplementation(fakeExtract);
});

describe("embedChunks", () => {
  it("embeds a batch in one call and keeps each vector with its chunk", async () => {
    const chunks = [chunk(0, "a"), chunk(1, "bbbb"), chunk(2, "cc")];
    const out = await embedChunks(chunks);

    expect(xenova.extractor).toHaveBeenCalledTimes(1);
    expect(xenova.extractor.mock.calls[0][0]).toEqual(["a", "bbbb", "cc"]);
    expect(out.map((c) => c.id)).toEqual(["c0", "c1", "c2"]);
    expect(out.map((c) => c.embedding)).toEqual([[1, 1.5, 0], [4, 4.5, 1], [2, 2.5, 2]]);
  });

  it("splits large inputs into several batches, still in order", async () => {
    const chunks = Array.from({ length: 70 }, (_, i) => chunk(i, "x".repeat(i + 1)));
    const out = await embedChunks(chunks);

    expect(xenova.extractor.mock.calls.length).toBeGreaterThan(1);
    expect(out).toHaveLength(70);
    out.forEach((c, i) => {
      expect(c.id).toBe(`c${i}`);
      expect(c.embedding?.[0]).toBe(i + 1);
    });
  });

  it("does not call the model for no chunks", async () => {
    expect(await embedChunks([])).toEqual([]);
    expect(xenova.extractor).not.toHaveBeenCalled();
  });
});

describe("embedQuery", () => {
  it("returns a plain number array", async () => {
    expect(await embedQuery("hello")).toEqual([5, 5.5, 0]);
  });
});
