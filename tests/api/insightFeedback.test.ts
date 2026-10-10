import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const llm = vi.hoisted(() => ({ generateJson: vi.fn(), generateText: vi.fn() }));
vi.mock("@/lib/llm", () => ({
  FAST_MODEL: "fast-model",
  SMART_MODEL: "smart-model",
  generateJson: llm.generateJson,
  generateText: llm.generateText,
}));
const rag = vi.hoisted(() => ({ retrieveContext: vi.fn(), queryGraph: vi.fn() }));
vi.mock("@/lib/rag/retrieve", () => ({ retrieveContext: rag.retrieveContext }));
vi.mock("@/lib/db/knowledgeGraph", () => ({ queryGraph: rag.queryGraph }));

// data/ is resolved from process.cwd() when the modules load, so point cwd at a temp dir first.
let tmpRoot: string;
let routes: {
  feedback: typeof import("@/app/api/insight-feedback/route");
  analyze: typeof import("@/app/api/analyze/route");
};

const emptyAnalysis = {
  insights: [],
  dealSheet: [],
  concessions: [],
  walkAway: { level: "unknown", term: "", theirOffer: "", ourLimit: "", explanation: "" },
};

beforeEach(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-fb-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  llm.generateJson.mockReset().mockResolvedValue(emptyAnalysis);
  rag.retrieveContext.mockReset().mockResolvedValue([]);
  rag.queryGraph.mockReset().mockReturnValue([]);
  vi.resetModules();
  routes = {
    feedback: await import("@/app/api/insight-feedback/route"),
    analyze: await import("@/app/api/analyze/route"),
  };
});

afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const post = (url: string, handler: (req: NextRequest) => Promise<Response>, body: unknown) =>
  handler(new NextRequest(`http://localhost${url}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

const vote = (body: Record<string, unknown>) =>
  post("/api/insight-feedback", routes.feedback.POST, { meetingId: "m1", insightId: "i1", text: "Ask about their deadline", type: "question", ...body });

const stored = () => JSON.parse(fs.readFileSync(path.join(tmpRoot, "data", "feedback", "m1.json"), "utf8"));

describe("POST /api/insight-feedback", () => {
  it("stores a vote and replaces it when the user changes their mind", async () => {
    expect((await vote({ vote: "up" })).status).toBe(200);
    await vote({ vote: "down" });
    expect(stored()).toHaveLength(1);
    expect(stored()[0]).toMatchObject({ insightId: "i1", vote: "down", text: "Ask about their deadline" });
  });

  it("clears a vote with null", async () => {
    await vote({ vote: "up" });
    await vote({ vote: null });
    expect(stored()).toEqual([]);
  });

  it("rejects a bad meetingId or vote", async () => {
    expect((await vote({ meetingId: "../x", vote: "up" })).status).toBe(400);
    expect((await vote({ vote: "maybe" })).status).toBe(400);
  });

  it("feeds votes into the live coach's next analysis", async () => {
    vi.useFakeTimers();
    const context = { setup: { walkAwayCondition: "" } };
    await post("/api/analyze", routes.analyze.POST, { meetingId: "m1", segments: [{ speaker: "them", text: "hi" }], isFirstCall: true, context });
    await vote({ vote: "down" });
    vi.advanceTimersByTime(9000);
    await post("/api/analyze", routes.analyze.POST, { meetingId: "m1", segments: [{ speaker: "them", text: "so" }] });
    const prompt = llm.generateJson.mock.calls[1][0].prompt as string;
    expect(prompt).toContain("Not helpful, avoid this kind of tip: Ask about their deadline");
  });
});
