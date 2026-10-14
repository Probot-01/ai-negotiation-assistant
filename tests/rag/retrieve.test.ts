import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const collection = vi.hoisted(() => ({ get: vi.fn(), delete: vi.fn() }));
const chroma = vi.hoisted(() => ({
  upsertChunks: vi.fn(),
  queryChunks: vi.fn(),
  getOrCreateCollection: vi.fn(),
}));
vi.mock("@/lib/db/vectorStore", () => chroma);
vi.mock("@/lib/rag/embedder", () => ({
  embedQuery: vi.fn(),
  embedChunks: vi.fn(async (chunks: unknown[]) => chunks.map((c) => ({ ...(c as object), embedding: [0.1] }))),
}));
vi.mock("@/lib/rag/reranker", () => ({ rerankChunks: vi.fn() }));

import type { DocumentChunk } from "@/types/chunk";

let tmpRoot: string;
let ingestDocument: typeof import("@/lib/rag/retrieve").ingestDocument;

const sentence = (i: number) => `Sentence number ${i} talks about pricing tiers and renewal terms for the contract.`;
const longText = Array.from({ length: 80 }, (_, i) => sentence(i)).join(" ");
const upsertedIds = (n: number) => (chroma.upsertChunks.mock.calls[n][1] as DocumentChunk[]).map((c) => c.id);

beforeEach(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-rag-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  chroma.upsertChunks.mockReset().mockResolvedValue(undefined);
  chroma.getOrCreateCollection.mockReset().mockResolvedValue(collection);
  collection.get.mockReset().mockResolvedValue({ ids: [] });
  collection.delete.mockReset().mockResolvedValue(undefined);
  vi.resetModules();
  ({ ingestDocument } = await import("@/lib/rag/retrieve"));
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("ingestDocument chunk ids", () => {
  it("gives the same text the same chunk ids every time, so Chroma's upsert overwrites them", async () => {
    await ingestDocument("m1", longText, { sourceType: "upload" });
    await ingestDocument("m1", longText, { sourceType: "upload" });
    expect(upsertedIds(0).length).toBeGreaterThan(1);
    expect(upsertedIds(1)).toEqual(upsertedIds(0));
    // Different text without a sourceId is a different source.
    await ingestDocument("m1", longText + " One more.", { sourceType: "upload" });
    expect(upsertedIds(2)).not.toContain(upsertedIds(0)[0]);
  });

  it("with a fixed sourceId and replaceSource, removes chunks a shorter new version no longer has", async () => {
    await ingestDocument("m1", longText, { sourceId: "transcript", sourceType: "recap" }, { replaceSource: true });
    const first = upsertedIds(0);
    collection.get.mockResolvedValue({ ids: first });

    await ingestDocument("m1", "A much shorter recap now.", { sourceId: "transcript", sourceType: "recap" }, { replaceSource: true });
    const second = upsertedIds(1);
    expect(second).toEqual([first[0]]);
    expect(collection.get).toHaveBeenLastCalledWith({ where: { sourceId: "transcript" }, include: [] });
    expect(collection.delete).toHaveBeenLastCalledWith({ ids: first.slice(1) });
  });

  it("does not look for stale chunks unless asked", async () => {
    await ingestDocument("m1", longText, { sourceId: "s1", sourceType: "research" });
    expect(chroma.getOrCreateCollection).not.toHaveBeenCalled();
  });
});
