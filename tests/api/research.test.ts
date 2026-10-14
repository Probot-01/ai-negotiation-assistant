import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_SETUP } from "@/lib/demo/sampleMeeting";
import type { ResearchSummary } from "@/types/research";

const llm = vi.hoisted(() => ({ generateJson: vi.fn() }));
const search = vi.hoisted(() => ({ searchAll: vi.fn() }));
const docs = vi.hoisted(() => ({ embedQuery: vi.fn(), queryChunks: vi.fn(), listEntities: vi.fn(), ingestDocument: vi.fn() }));

vi.mock("@/lib/llm", () => ({
  FAST_MODEL: "fast-model",
  SMART_MODEL: "smart-model",
  generateJson: llm.generateJson,
}));
vi.mock("@/lib/research/tavily", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/research/tavily")>()),
  searchAll: search.searchAll,
}));
// Keep the pipeline off ChromaDB, the embedding model and the disk.
vi.mock("@/lib/rag/retrieve", () => ({ ingestDocument: docs.ingestDocument }));
vi.mock("@/lib/rag/embedder", () => ({ embedQuery: docs.embedQuery }));
vi.mock("@/lib/db/vectorStore", () => ({ queryChunks: docs.queryChunks }));
vi.mock("@/lib/db/knowledgeGraph", () => ({ listEntities: docs.listEntities }));

import { POST } from "@/app/api/research/route";

const validBrief = {
  situationAnalysis: "Acme is under cost pressure after layoffs [F1], which gives us room to trade term length for price. ".repeat(2),
  theirLikelyPosition: "They will push for a lower annual price and a shorter commitment.",
  theirConstraints: ["Cost pressure after layoffs [F1]"],
  ourLeveragePoints: ["Switching costs for an installed product"],
  recommendedStrategy: "Anchor on a three-year term with a modest discount, and trade price only for term length and case studies.",
  suggestedQuestions: ["Q1?", "Q2?", "Q3?", "Q4?", "Q5?"],
  redFlags: ["They mention a competitor's price by name"],
  batnaReminder: "If they will not go above $40k per year, walk away and pursue the other renewal pipeline.",
};

const research: ResearchSummary = {
  sources: [{ id: "id-1", title: "Acme cuts staff", url: "https://news.example/acme", snippet: "Acme laid off 12% of staff.", sourceType: "news" }],
  findings: [{ claim: "Acme laid off 12% of staff.", supportingSourceIds: ["id-1"], confidence: "high" }],
  entitiesFound: [],
  gaps: [],
};

function request(body: unknown) {
  return new NextRequest("http://localhost:3000/api/research", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

/** Reads the SSE stream to the end and returns its events. */
async function events(res: Response): Promise<{ stage: string; message?: string; data?: unknown }[]> {
  const text = await res.text();
  return text
    .split("\n\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)));
}

beforeEach(() => {
  llm.generateJson.mockReset().mockResolvedValue(validBrief);
  search.searchAll.mockReset().mockResolvedValue({ sources: [], emptyTopics: [] });
  docs.embedQuery.mockReset().mockResolvedValue([0.1]);
  docs.queryChunks.mockReset().mockResolvedValue([]);
  docs.listEntities.mockReset().mockReturnValue([]);
  docs.ingestDocument.mockReset().mockResolvedValue(1);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("POST /api/research", () => {
  it("rejects a missing or malformed meetingId with 400", async () => {
    for (const meetingId of [undefined, "", "../../etc/passwd", "a/b", "x".repeat(65), 42]) {
      const res = await POST(request({ meetingId, setup: DEMO_SETUP }));
      expect(res.status).toBe(400);
    }
    expect(llm.generateJson).not.toHaveBeenCalled();
  });

  it("rejects oversized setup fields with 400", async () => {
    const res = await POST(request({ meetingId: "m1", setup: { ...DEMO_SETUP, counterpartyCompany: "x".repeat(201) } }));
    expect(res.status).toBe(400);
    const res2 = await POST(request({ meetingId: "m1", setup: { ...DEMO_SETUP, userGoal: "x".repeat(2001) } }));
    expect(res2.status).toBe(400);
    expect(search.searchAll).not.toHaveBeenCalled();
  });

  it("rejects malformed research on a strategy-only retry", async () => {
    const res = await POST(request({ meetingId: "m1", setup: DEMO_SETUP, research: { findings: "nope" } }));
    expect(res.status).toBe(400);
  });

  it("reruns only the strategy step when research is supplied: no web search, no re-indexing", async () => {
    const res = await POST(request({ meetingId: "m1", setup: DEMO_SETUP, research }));
    expect(res.status).toBe(200);
    const stream = await events(res);

    expect(search.searchAll).not.toHaveBeenCalled();
    expect(docs.ingestDocument).not.toHaveBeenCalled();
    expect(llm.generateJson).toHaveBeenCalledTimes(1);
    expect(stream.map((e) => e.stage)).toEqual(["research_complete", "strategizing", "complete"]);
    expect(stream.at(-1)?.data).toEqual({ research, strategy: validBrief });
  });

  it("runs web research when no research is supplied", async () => {
    const res = await POST(request({ meetingId: "m1", setup: DEMO_SETUP }));
    const stream = await events(res);
    expect(search.searchAll).toHaveBeenCalledTimes(1);
    expect(stream[0].stage).toBe("researching");
    expect(stream.at(-1)?.stage).toBe("complete");
  });

  it("stops the pipeline when the client cancels before the strategy step", async () => {
    let releaseDocs: (v: unknown) => void = () => {};
    docs.queryChunks.mockImplementation(() => new Promise((resolve) => { releaseDocs = resolve; }));
    const res = await POST(request({ meetingId: "m1", setup: DEMO_SETUP, research }));
    const reader = res.body!.getReader();
    await reader.read();
    await reader.cancel();
    releaseDocs([]);
    await new Promise((r) => setTimeout(r, 10));
    expect(llm.generateJson).not.toHaveBeenCalled();
  });

  it("does not throw when the pipeline finishes after the client went away", async () => {
    let releaseBrief: (v: unknown) => void = () => {};
    llm.generateJson.mockImplementation(() => new Promise((resolve) => { releaseBrief = resolve; }));
    const res = await POST(request({ meetingId: "m1", setup: DEMO_SETUP, research }));
    const reader = res.body!.getReader();
    await vi.waitFor(() => expect(llm.generateJson).toHaveBeenCalled());
    await reader.cancel();
    releaseBrief(validBrief);
    // The orchestrator resolves after cancel(); the route must not enqueue or close twice.
    await new Promise((r) => setTimeout(r, 10));
    expect(console.error).not.toHaveBeenCalledWith("[API/research] Stream error:", expect.anything());
  });
});
