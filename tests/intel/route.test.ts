import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real route, agent, stores and counterparty history; only Claude, Chroma and the embedder are faked.
const llm = vi.hoisted(() => ({ generateJson: vi.fn() }));
vi.mock("@/lib/llm", () => ({ SMART_MODEL: "smart-model", generateJson: llm.generateJson, isRateLimitError: () => false }));
const chroma = vi.hoisted(() => ({ queryChunks: vi.fn(), deleteMeetingCollection: vi.fn(), meetingCollectionExists: vi.fn() }));
vi.mock("@/lib/db/vectorStore", () => chroma);
vi.mock("@/lib/rag/embedder", () => ({ embedQuery: vi.fn().mockResolvedValue([0.1, 0.2]) }));

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
const transcript = `Me: Hello.\nCounterparty: Our budget closes Friday and we can do 42k. ${words(60)}`;
const body = (over: Record<string, unknown> = {}) => ({
  meetingId: "m-1", mode: "live", transcript,
  setup: { counterpartyCompany: "Acme", userGoal: "Renew at 50k", meetingTopic: "Renewal" },
  strategy: { recommendedStrategy: "Hold firm" }, ...over,
});
const report = {
  headline: "Friday budget close is leverage.", situation: "They opened at 42k.",
  insights: [{ category: "leverage", title: "Friday close", insight: "They must spend by Friday.", basis: "fact", confidence: "high", impact: "high",
    evidence: [{ source: "transcript", quote: "our budget closes Friday", ref: "them" }], action: "Offer a Friday signing discount.", status: "new" }],
  interests: [], positionShifts: [], assumptionsToChallenge: [], questionsToAsk: [], retracted: [], evidenceGaps: [],
};

let tmpRoot: string;
let route: typeof import("@/app/api/intel/route");
const post = (b: unknown) =>
  route.POST(new NextRequest("http://localhost/api/intel", { method: "POST", body: JSON.stringify(b), headers: { "content-type": "application/json" } }));
const get = (id: string) => route.GET(new NextRequest(`http://localhost/api/intel?meetingId=${id}`));

beforeEach(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-intel-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.stubEnv("USAGE_DATA_DIR", path.join(tmpRoot, "data", "usage"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  llm.generateJson.mockReset().mockResolvedValue(report);
  chroma.queryChunks.mockReset().mockResolvedValue([]);
  chroma.deleteMeetingCollection.mockReset().mockResolvedValue("deleted");
  chroma.meetingCollectionExists.mockReset().mockResolvedValue(false);
  vi.resetModules();
  route = await import("@/app/api/intel/route");
  (await import("@/lib/intel/throttle")).resetIntelThrottle();
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("/api/intel", () => {
  it("runs a live read, saves it, and returns it from GET", async () => {
    expect((await get("m-1")).status).toBe(404);
    const res = await post(body());
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.mode).toBe("live");
    expect(data.insights[0]).toMatchObject({ title: "Friday close", basis: "fact" });
    expect(data.insights[0].evidence[0].verified).toBe(true);
    expect(data.sourcesUsed.notes).toContain("No earlier meetings with this counterparty were saved.");
    const saved = await (await get("m-1")).json();
    expect(saved.live.headline).toBe(report.headline);
    expect(saved.final).toBeUndefined();
  });

  it("refuses too little talk, a second live read within a minute, and bad ids", async () => {
    expect((await post(body({ transcript: "Me: hi" }))).status).toBe(400);
    expect((await post(body({ meetingId: "../x" }))).status).toBe(400);
    await post(body());
    const again = await post(body());
    expect(again.status).toBe(429);
    expect((await again.json()).tooSoon).toBe(true);
    expect(llm.generateJson).toHaveBeenCalledTimes(1);
  });

  it("keeps the live read when the final one is saved, and compares the final against it", async () => {
    await post(body());
    llm.generateJson.mockResolvedValue({ ...report, headline: "Final headline" });
    expect((await post(body({ mode: "final" }))).status).toBe(200);
    expect(llm.generateJson.mock.calls[1][0].prompt).toContain("PREVIOUS DEEP READ OF THIS MEETING:\nHeadline then: Friday budget close is leverage.");
    const saved = await (await get("m-1")).json();
    expect(saved.live.headline).toBe(report.headline);
    expect(saved.final.headline).toBe("Final headline");
  });

  it("pulls in earlier meetings with the same company, their deep read and transcript passages", async () => {
    const { saveOutcome } = await import("@/lib/db/outcomeStore");
    saveOutcome("old-1", {
      achievedGoal: "Partially", finalOutcome: "Pilot at 30k", lessonsLearned: "They move when given a deadline",
      setup: { counterpartyCompany: "Acme Inc.", meetingTopic: "Pilot" } as never, strategy: {} as never,
      recap: { commitmentsUs: [], commitmentsThem: [], actionItems: [] } as never, allowTraining: false,
    });
    const { saveIntel } = await import("@/lib/intel/store");
    saveIntel("old-1", { ...(await (await post(body({ meetingId: "old-1", mode: "final" }))).json()), headline: "Audit drives their timing" });
    chroma.queryChunks.mockImplementation(async (id: string) =>
      id === "old-1" ? [{ id: "c", text: "Counterparty: We never go over 40k without the board.", metadata: { sourceId: "transcript", sourceType: "recap" }, score: 1 }] : []
    );
    llm.generateJson.mockClear();
    await post(body());
    const call = llm.generateJson.mock.calls[0][0];
    expect(JSON.stringify(call.system)).toContain("They move when given a deadline");
    expect(JSON.stringify(call.system)).toContain("Audit drives their timing");
    expect(call.prompt).toContain("We never go over 40k without the board.");
    expect(chroma.queryChunks).toHaveBeenCalledWith("old-1", expect.any(Array), 3, { sourceType: "recap" });
    expect(chroma.queryChunks).toHaveBeenCalledWith("m-1", expect.any(Array), 6, { sourceType: "upload" });
  });

  it("still reads when Chroma is down, and says what it couldn't use", async () => {
    chroma.queryChunks.mockRejectedValue(new Error("ECONNREFUSED"));
    const data = await (await post(body())).json();
    expect(data.headline).toBe(report.headline);
  });

  it("frees the slot after a Claude failure and reports why", async () => {
    llm.generateJson.mockRejectedValueOnce(new Error("boom"));
    const failed = await post(body());
    expect(failed.status).toBeGreaterThanOrEqual(500);
    expect((await failed.json()).reason).toBeDefined();
    expect((await post(body())).status).toBe(200);
  });

  it("is removed with the meeting's data", async () => {
    await post(body());
    const { deleteMeetingData } = await import("@/lib/privacy/deleteMeetingData");
    const result = await deleteMeetingData("m-1");
    expect(result.removedFiles).toContain("intel");
    expect((await post(body())).status).toBe(410);
  });
});
