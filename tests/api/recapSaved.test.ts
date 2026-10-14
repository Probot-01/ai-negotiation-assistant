import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real RecapAgent, follow-up and recap stores; only Claude, Chroma and the embedder are faked.
const llm = vi.hoisted(() => ({ generateJson: vi.fn() }));
vi.mock("@/lib/llm", () => ({ SMART_MODEL: "smart-model", generateJson: llm.generateJson, isRateLimitError: () => false }));
const rag = vi.hoisted(() => ({ ingestDocument: vi.fn() }));
vi.mock("@/lib/rag/retrieve", () => ({ ingestDocument: rag.ingestDocument }));
const chroma = vi.hoisted(() => ({ deleteMeetingCollection: vi.fn(), meetingCollectionExists: vi.fn() }));
vi.mock("@/lib/db/vectorStore", () => ({
  deleteMeetingCollection: chroma.deleteMeetingCollection,
  meetingCollectionExists: chroma.meetingCollectionExists,
}));

const claudeRecap = (actionItems: { task: string; owner: string; side: "us" | "them" }[]) => ({
  outcome: "They offered 42k; we held at 50k and agreed to talk again Friday after their budget review.",
  commitmentsUs: [],
  commitmentsThem: [],
  actionItems,
  keyMoments: ["They revealed the Friday budget close"],
  whatWorked: "Holding at 50k as the brief recommended kept the anchor high.",
  whatToImprove: "We could have asked what else they could offer before restating the price.",
  nextSteps: ["Prepare a 46k option with a longer term"],
  followUpEmail: "Hi team, thanks for the time today. ".repeat(5),
});

const body = {
  meetingId: "m-1",
  setup: { counterpartyCompany: "Acme", meetingTopic: "Renewal" },
  strategy: { recommendedStrategy: "Hold firm" },
  fullTranscript: "Me: hello there\nCounterparty: hi",
  meetingDate: "2026-10-10",
};

let tmpRoot: string;
let route: typeof import("@/app/api/recap/route");

const post = (b: unknown = body) =>
  route.POST(new NextRequest("http://localhost/api/recap", { method: "POST", body: JSON.stringify(b), headers: { "content-type": "application/json" } }));
const get = (meetingId: string) => route.GET(new NextRequest(`http://localhost/api/recap?meetingId=${encodeURIComponent(meetingId)}`));
const dataFile = (subdir: string, id: string) => path.join(tmpRoot, "data", subdir, `${id}.json`);

beforeEach(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-recap-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.stubEnv("USAGE_DATA_DIR", path.join(tmpRoot, "data", "usage"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  llm.generateJson.mockReset().mockResolvedValue(claudeRecap([{ task: "Send the revised quote", owner: "Acme", side: "them" }]));
  rag.ingestDocument.mockReset().mockResolvedValue(1);
  chroma.deleteMeetingCollection.mockReset().mockResolvedValue("deleted");
  chroma.meetingCollectionExists.mockReset().mockResolvedValue(false);
  vi.resetModules();
  route = await import("@/app/api/recap/route");
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("saved recaps", () => {
  it("saves the generated recap and loads it again without calling Claude or re-indexing", async () => {
    const generated = await (await post()).json();
    expect(llm.generateJson).toHaveBeenCalledTimes(1);
    expect(rag.ingestDocument).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(dataFile("recaps", "m-1"))).toBe(true);

    const res = await get("m-1");
    expect(res.status).toBe(200);
    const loaded = await res.json();
    expect(loaded.outcome).toBe(generated.outcome);
    expect(loaded.actionItems).toEqual(generated.actionItems);
    expect(loaded.generatedAt).toBe(generated.generatedAt);
    expect(loaded.followUps.map((f: { id: string }) => f.id)).toEqual(generated.followUps.map((f: { id: string }) => f.id));
    expect(llm.generateJson).toHaveBeenCalledTimes(1);
    expect(rag.ingestDocument).toHaveBeenCalledTimes(1);
  });

  it("returns the follow-ups as they stand now, with any ticks", async () => {
    const generated = await (await post()).json();
    const { setFollowUpStatus } = await import("@/lib/followups/store");
    setFollowUpStatus("m-1", generated.followUps[0].id, "done");
    expect((await (await get("m-1")).json()).followUps[0].status).toBe("done");
  });

  it("answers 404 when nothing was saved and 400 for an unsafe id", async () => {
    expect((await get("m-2")).status).toBe(404);
    expect((await get("../etc")).status).toBe(400);
  });

  it("regenerating replaces the recap and keeps ticked follow-ups", async () => {
    const first = await (await post()).json();
    const { setFollowUpStatus } = await import("@/lib/followups/store");
    setFollowUpStatus("m-1", first.followUps[0].id, "done");

    llm.generateJson.mockResolvedValue(claudeRecap([{ task: "Book the next call", owner: "Us", side: "us" }]));
    const again = await (await post()).json();
    expect(llm.generateJson).toHaveBeenCalledTimes(2);
    expect(again.actionItems.map((a: { task: string }) => a.task)).toEqual(["Book the next call"]);
    expect(again.followUps).toEqual([
      expect.objectContaining({ task: "Book the next call", status: "open" }),
      expect.objectContaining({ id: first.followUps[0].id, task: "Send the revised quote", status: "done" }),
    ]);
    expect((await (await get("m-1")).json()).actionItems).toEqual(again.actionItems);
  });
});

describe("recaps and deleted meetings", () => {
  it("is removed when the meeting is deleted", async () => {
    await post();
    const { deleteMeetingData, MEETING_DATA_SUBDIRS } = await import("@/lib/privacy/deleteMeetingData");
    expect(MEETING_DATA_SUBDIRS).toContain("recaps");
    const result = await deleteMeetingData("m-1", { retryDelayMs: 0 });
    expect(result.removedFiles).toEqual(expect.arrayContaining(["recaps", "followups"]));
    expect(fs.existsSync(dataFile("recaps", "m-1"))).toBe(false);
    expect((await get("m-1")).status).toBe(404);
  });

  it("writes nothing back when the meeting is deleted while Claude is working", async () => {
    const { deleteMeetingData } = await import("@/lib/privacy/deleteMeetingData");
    llm.generateJson.mockImplementation(async () => {
      await deleteMeetingData("m-1", { retryDelayMs: 0 });
      return claudeRecap([{ task: "Send the revised quote", owner: "Acme", side: "them" }]);
    });
    const res = await post();
    expect(res.status).toBe(410);
    expect(fs.existsSync(dataFile("recaps", "m-1"))).toBe(false);
    expect(fs.existsSync(dataFile("followups", "m-1"))).toBe(false);
    expect(rag.ingestDocument).not.toHaveBeenCalled();

    // And a new request for it is refused before Claude is called.
    llm.generateJson.mockClear();
    expect((await post()).status).toBe(410);
    expect(llm.generateJson).not.toHaveBeenCalled();
  });
});
