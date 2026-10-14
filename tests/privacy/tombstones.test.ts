import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const chroma = vi.hoisted(() => ({
  deleteMeetingCollection: vi.fn(),
  meetingCollectionExists: vi.fn(),
  upsertChunks: vi.fn(),
  queryChunks: vi.fn(),
  getOrCreateCollection: vi.fn(),
}));
vi.mock("@/lib/db/vectorStore", () => chroma);
vi.mock("@/lib/rag/embedder", () => ({
  embedQuery: vi.fn(),
  embedChunks: vi.fn(async (chunks: unknown[]) => chunks.map((c) => ({ ...(c as object), embedding: [0.1] }))),
}));

let tmpRoot: string;
let usageDir: string;

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-tomb-"));
  usageDir = path.join(tmpRoot, "data", "usage");
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.stubEnv("USAGE_DATA_DIR", usageDir);
  chroma.deleteMeetingCollection.mockReset().mockResolvedValue("deleted");
  chroma.meetingCollectionExists.mockReset().mockResolvedValue(false);
  chroma.upsertChunks.mockReset().mockResolvedValue(undefined);
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const call = { label: "Recap", model: "claude-sonnet-5-5", usage: { input_tokens: 1000, output_tokens: 200 }, durationMs: 5 };

describe("writes after a meeting is deleted", () => {
  it("usage from a Claude call that finishes after the delete is not saved", async () => {
    const usage = await import("@/lib/observability/usage");
    const { deleteMeetingData } = await import("@/lib/privacy/deleteMeetingData");
    usage.withMeeting("m1", () => usage.recordUsage(call));
    await deleteMeetingData("m1", { retryDelayMs: 0 });

    usage.withMeeting("m1", () => usage.recordUsage(call));
    expect(fs.existsSync(path.join(usageDir, "m1.json"))).toBe(false);
    expect(usage.getMeetingUsage("m1").calls).toBe(0);
    // Other meetings are unaffected.
    usage.withMeeting("m2", () => usage.recordUsage(call));
    expect(fs.existsSync(path.join(usageDir, "m2.json"))).toBe(true);
  });

  it("follow-ups and recaps refuse to write", async () => {
    const followups = await import("@/lib/followups/store");
    const recaps = await import("@/lib/recap/store");
    const { MeetingDeletedError } = await import("@/lib/privacy/tombstones");
    const { deleteMeetingData } = await import("@/lib/privacy/deleteMeetingData");
    const [item] = followups.saveFollowUpsFromRecap("m1", "Renewal", [{ task: "Send the quote", owner: "x", side: "them" }]);
    await deleteMeetingData("m1", { retryDelayMs: 0 });

    expect(() => followups.saveFollowUpsFromRecap("m1", "Renewal", [{ task: "Send the quote", owner: "x" }])).toThrow(MeetingDeletedError);
    expect(followups.setFollowUpStatus("m1", item.id, "done")).toBeNull();
    expect(() => recaps.saveRecap("m1", { outcome: "o" } as never)).toThrow(MeetingDeletedError);
    expect(fs.existsSync(path.join(tmpRoot, "data", "followups", "m1.json"))).toBe(false);
    expect(fs.existsSync(path.join(tmpRoot, "data", "recaps", "m1.json"))).toBe(false);
  });

  it("ingest refuses before and after embedding, so the search index isn't recreated", async () => {
    const { ingestDocument } = await import("@/lib/rag/retrieve");
    const { deleteMeetingData } = await import("@/lib/privacy/deleteMeetingData");
    const { MeetingDeletedError } = await import("@/lib/privacy/tombstones");
    await deleteMeetingData("m1", { retryDelayMs: 0 });
    await expect(ingestDocument("m1", "Some text to index.", { sourceType: "recap" })).rejects.toThrow(MeetingDeletedError);

    // Deleted while the chunks were being embedded.
    const embedder = await import("@/lib/rag/embedder");
    vi.mocked(embedder.embedChunks).mockImplementationOnce(async (chunks) => {
      await deleteMeetingData("m2", { retryDelayMs: 0 });
      return chunks;
    });
    await expect(ingestDocument("m2", "Some text to index.", { sourceType: "recap" })).rejects.toThrow(MeetingDeletedError);
    expect(chroma.upsertChunks).not.toHaveBeenCalled();
  });

  it("remembers deleted meetings across a restart and forgets them after the TTL", async () => {
    const tombstones = await import("@/lib/privacy/tombstones");
    const at = new Date("2026-10-10T12:00:00Z");
    tombstones.markMeetingDeleted("m1", at);
    expect(JSON.parse(fs.readFileSync(path.join(tmpRoot, "data", "deleted.json"), "utf8"))).toHaveProperty("m1");

    tombstones.resetTombstoneCache(); // a restart: memory is empty, the file remains
    expect(tombstones.isMeetingDeleted("m1", at)).toBe(true);
    expect(tombstones.isMeetingDeleted("m2", at)).toBe(false);
    expect(tombstones.isMeetingDeleted("m1", new Date(at.getTime() + tombstones.TOMBSTONE_TTL_MS + 1))).toBe(false);

    // Expired entries are pruned on the next write.
    tombstones.markMeetingDeleted("m3", new Date(at.getTime() + tombstones.TOMBSTONE_TTL_MS + 1));
    const saved = JSON.parse(fs.readFileSync(path.join(tmpRoot, "data", "deleted.json"), "utf8"));
    expect(Object.keys(saved)).toEqual(["m3"]);
  });
});
