import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({
  deleteCollection: vi.fn(),
  getCollection: vi.fn(),
  listCollections: vi.fn(),
  getOrCreateCollection: vi.fn(),
}));

vi.mock("chromadb", () => ({
  ChromaClient: class {
    deleteCollection = client.deleteCollection;
    getCollection = client.getCollection;
    listCollections = client.listCollections;
    getOrCreateCollection = client.getOrCreateCollection;
  },
}));

function notFound() {
  const error = new Error("The requested resource could not be found");
  error.name = "ChromaNotFoundError";
  return error;
}

let tmpRoot: string;
let store: typeof import("@/lib/db/vectorStore");

beforeEach(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-vs-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  for (const fn of Object.values(client)) fn.mockReset();
  vi.resetModules();
  store = await import("@/lib/db/vectorStore");
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("deleteMeetingCollection", () => {
  it("drops meeting_<id>", async () => {
    client.deleteCollection.mockResolvedValue(undefined);
    expect(await store.deleteMeetingCollection("abc")).toBe("deleted");
    expect(client.deleteCollection).toHaveBeenCalledWith({ name: "meeting_abc" });
  });

  it("treats a missing collection as already deleted", async () => {
    client.deleteCollection.mockRejectedValue(notFound());
    expect(await store.deleteMeetingCollection("abc")).toBe("not_found");
    client.deleteCollection.mockRejectedValue(new Error("Collection meeting_abc does not exist."));
    expect(await store.deleteMeetingCollection("abc")).toBe("not_found");
  });

  it("throws when Chroma is unreachable instead of pretending it worked", async () => {
    client.deleteCollection.mockRejectedValue(new TypeError("fetch failed"));
    await expect(store.deleteMeetingCollection("abc")).rejects.toThrow("fetch failed");
  });
});

describe("meetingCollectionExists", () => {
  it("is true when Chroma returns the collection, false when not found", async () => {
    client.getCollection.mockResolvedValueOnce({ name: "meeting_x" });
    expect(await store.meetingCollectionExists("x")).toBe(true);
    client.getCollection.mockRejectedValueOnce(notFound());
    expect(await store.meetingCollectionExists("x")).toBe(false);
  });

  it("throws on connection errors", async () => {
    client.getCollection.mockRejectedValue(new TypeError("fetch failed"));
    await expect(store.meetingCollectionExists("x")).rejects.toThrow();
  });
});

describe("listMeetingCollectionIds", () => {
  it("pages through every collection and keeps only meeting ones", async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({ name: `meeting_m${i}` }));
    const page2 = [{ name: "meeting_last" }, { name: "some_other_collection" }];
    client.listCollections.mockResolvedValueOnce(page1).mockResolvedValueOnce(page2);
    const ids = await store.listMeetingCollectionIds();
    expect(ids).toHaveLength(101);
    expect(ids.at(-1)).toBe("last");
    expect(client.listCollections).toHaveBeenNthCalledWith(2, { limit: 100, offset: 100 });
  });
});

describe("upsertChunks", () => {
  it("records meeting activity for the retention clock", async () => {
    const upsert = vi.fn().mockResolvedValue(undefined);
    client.getOrCreateCollection.mockResolvedValue({ upsert });
    await store.upsertChunks("m1", [
      { id: "c1", text: "hello", embedding: [0.1], metadata: { sourceId: "s", sourceType: "upload", entityIds: [] } },
    ]);
    expect(upsert).toHaveBeenCalled();
    const activity = JSON.parse(fs.readFileSync(path.join(tmpRoot, "data", "activity", "m1.json"), "utf8"));
    expect(activity.meetingId).toBe("m1");
  });
});

describe("embedding function", () => {
  it("creates collections with embeddingFunction null so chromadb never loads its default embedder", async () => {
    client.getOrCreateCollection.mockResolvedValue({ upsert: vi.fn() });
    await store.getOrCreateCollection("m1");
    expect(client.getOrCreateCollection).toHaveBeenCalledWith(
      expect.objectContaining({ name: "meeting_m1", embeddingFunction: null, configuration: { hnsw: { space: "cosine" } } })
    );
  });

  it("opens existing collections with an explicit (non-embedding) function for queries", async () => {
    const query = vi.fn().mockResolvedValue({ ids: [[]], documents: [[]], metadatas: [[]], distances: [[]] });
    client.getCollection.mockResolvedValue({ query, configuration: { hnsw: { space: "cosine" } } });
    await store.queryChunks("m1", [0.1], 5);
    const args = client.getCollection.mock.calls[0][0];
    expect(args.name).toBe("meeting_m1");
    expect(args.embeddingFunction).toBeDefined();
    await expect(args.embeddingFunction.generate(["x"])).rejects.toThrow(/embedder/);
  });
});

describe("queryChunks", () => {
  it("returns [] for a meeting with no collection, without creating one", async () => {
    client.getCollection.mockRejectedValue(notFound());
    expect(await store.queryChunks("nothing-yet", [0.1], 5)).toEqual([]);
    expect(client.getOrCreateCollection).not.toHaveBeenCalled();
  });

  it("passes a metadata filter and returns the stored file name", async () => {
    const query = vi.fn().mockResolvedValue({
      ids: [["c1"]],
      documents: [["Contract text"]],
      metadatas: [[{ sourceId: "u1", sourceType: "upload", filename: "contract.pdf" }]],
      distances: [[0.2]],
    });
    client.getCollection.mockResolvedValue({ query, configuration: { hnsw: { space: "cosine" } } });
    const [hit] = await store.queryChunks("m1", [0.1], 8, { sourceType: "upload" });
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ nResults: 8, where: { sourceType: "upload" } }));
    expect(hit.metadata.filename).toBe("contract.pdf");
    expect(hit.score).toBeCloseTo(0.8);
  });

  it("still throws when Chroma is unreachable", async () => {
    client.getCollection.mockRejectedValue(new TypeError("fetch failed"));
    await expect(store.queryChunks("m1", [0.1])).rejects.toThrow("fetch failed");
  });
});

describe("upsertChunks metadata", () => {
  it("stores the uploaded file name", async () => {
    const upsert = vi.fn().mockResolvedValue(undefined);
    client.getOrCreateCollection.mockResolvedValue({ upsert });
    await store.upsertChunks("m1", [
      { id: "c1", text: "hi", embedding: [0.1], metadata: { sourceId: "s", sourceType: "upload", entityIds: [], filename: "a.pdf" } as never },
    ]);
    expect(upsert.mock.calls[0][0].metadatas[0]).toEqual({ sourceId: "s", sourceType: "upload", filename: "a.pdf" });
  });
});

describe("chromaConnection", () => {
  it("uses host, port and ssl instead of the deprecated path", () => {
    expect(store.chromaConnection({})).toEqual({ host: "localhost", port: 8000, ssl: false });
    expect(store.chromaConnection({ CHROMA_HOST: "chroma", CHROMA_PORT: "9000" })).toEqual({ host: "chroma", port: 9000, ssl: false });
    expect(store.chromaConnection({ CHROMA_HOST: "https://db.example.com" })).toEqual({ host: "db.example.com", port: 443, ssl: true });
  });
});
