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
