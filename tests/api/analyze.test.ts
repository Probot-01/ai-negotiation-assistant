import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const llm = vi.hoisted(() => ({ generateJson: vi.fn(), generateText: vi.fn() }));
const rag = vi.hoisted(() => ({ retrieveContext: vi.fn(), queryGraph: vi.fn() }));

vi.mock("@/lib/llm", () => ({
  FAST_MODEL: "fast-model",
  SMART_MODEL: "smart-model",
  generateJson: llm.generateJson,
  generateText: llm.generateText,
}));
// Keep the live loop off ChromaDB and the disk.
vi.mock("@/lib/rag/retrieve", () => ({ retrieveContext: rag.retrieveContext }));
vi.mock("@/lib/db/knowledgeGraph", () => ({ queryGraph: rag.queryGraph }));

import { POST } from "@/app/api/analyze/route";

const MIN_INTERVAL_MS = 8000;
const context = { setup: { counterpartyCompany: "Acme", walkAwayCondition: "Below $40k per year" } };
const emptyAnalysis = {
  insights: [],
  dealSheet: [],
  walkAway: { level: "unknown", term: "", theirOffer: "", ourLimit: "", explanation: "" },
};

let idCounter = 0;
const newMeetingId = () => `meeting-${++idCounter}`;

type Segment = { speaker: "us" | "them"; text: string };

async function analyze(body: Record<string, unknown>) {
  const req = new NextRequest("http://localhost:3000/api/analyze", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  const res = await POST(req);
  return { status: res.status, body: await res.json() };
}

const start = (meetingId: string, segments: Segment[]) => analyze({ meetingId, segments, isFirstCall: true, context });
const send = (meetingId: string, segments: Segment[]) => analyze({ meetingId, segments });

/** The live-conversation part of the prompt sent to Claude on the nth analysis. */
function promptOf(call: number): string {
  return llm.generateJson.mock.calls[call][0].prompt as string;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-10T12:00:00Z"));
  llm.generateJson.mockReset().mockResolvedValue(emptyAnalysis);
  llm.generateText.mockReset().mockResolvedValue("summary");
  rag.retrieveContext.mockReset().mockResolvedValue([]);
  rag.queryGraph.mockReset().mockReturnValue([]);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
});

describe("POST /api/analyze: request handling", () => {
  it("rejects a malformed body with 400", async () => {
    const res = await analyze({ segments: "nope" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Invalid request");
  });

  it("asks for the meeting plan (409) when there is no session and no context", async () => {
    const res = await send(newMeetingId(), [{ speaker: "them", text: "hello" }]);
    expect(res.status).toBe(409);
    expect(res.body.needsContext).toBe(true);
    expect(llm.generateJson).not.toHaveBeenCalled();
  });

  it("puts the meeting plan in the cached system prompt", async () => {
    await start(newMeetingId(), [{ speaker: "them", text: "hello" }]);
    const system = llm.generateJson.mock.calls[0][0].system;
    expect(JSON.stringify(system)).toContain("Acme");
    expect(promptOf(0)).toContain("Below $40k per year");
  });
});

describe("POST /api/analyze: batching and throttling", () => {
  it("analyzes the first batch immediately", async () => {
    const id = newMeetingId();
    const res = await start(id, [
      { speaker: "them", text: "Our price is fifty thousand." },
      { speaker: "us", text: "That is above our budget." },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.analyzed).toBe(true);
    expect(res.body.pending).toBe(false);
    expect(llm.generateJson).toHaveBeenCalledTimes(1);
    expect(promptOf(0)).toContain("THEM: Our price is fifty thousand.");
    expect(promptOf(0)).toContain("US: That is above our budget.");
  });

  it("stores segments without calling Claude inside the throttle window", async () => {
    const id = newMeetingId();
    await start(id, [{ speaker: "them", text: "first" }]);

    vi.advanceTimersByTime(3000);
    const res = await send(id, [{ speaker: "them", text: "second" }]);

    expect(res.status).toBe(200);
    expect(res.body.analyzed).toBe(false);
    expect(res.body.pending).toBe(true);
    expect(res.body.retryAfterMs).toBe(MIN_INTERVAL_MS - 3000);
    expect(llm.generateJson).toHaveBeenCalledTimes(1);
  });

  it("never drops throttled segments: the next analysis includes them", async () => {
    const id = newMeetingId();
    await start(id, [{ speaker: "them", text: "first" }]);

    for (const text of ["second", "third", "fourth"]) {
      vi.advanceTimersByTime(1000);
      await send(id, [{ speaker: "them", text }]);
    }
    expect(llm.generateJson).toHaveBeenCalledTimes(1);

    // An empty flush after the window is enough to trigger the analysis of what is pending.
    vi.advanceTimersByTime(MIN_INTERVAL_MS);
    const res = await send(id, []);
    expect(res.body.analyzed).toBe(true);
    expect(llm.generateJson).toHaveBeenCalledTimes(2);
    for (const text of ["first", "second", "third", "fourth"]) {
      expect(promptOf(1)).toContain(`THEM: ${text}`);
    }
  });

  it("skips Claude when nothing new arrived since the last analysis", async () => {
    const id = newMeetingId();
    await start(id, [{ speaker: "them", text: "first" }]);
    vi.advanceTimersByTime(MIN_INTERVAL_MS * 2);
    const res = await send(id, []);
    expect(res.body.analyzed).toBe(false);
    expect(res.body.pending).toBe(false);
    expect(llm.generateJson).toHaveBeenCalledTimes(1);
  });

  it("does not start a second analysis while one is in flight", async () => {
    const id = newMeetingId();
    let finish!: (v: unknown) => void;
    llm.generateJson.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));

    const first = start(id, [{ speaker: "them", text: "first" }]);
    await vi.waitFor(() => expect(llm.generateJson).toHaveBeenCalledTimes(1));

    vi.advanceTimersByTime(MIN_INTERVAL_MS + 1);
    const during = await send(id, [{ speaker: "us", text: "while busy" }]);
    expect(during.body.analyzed).toBe(false);
    expect(during.body.pending).toBe(true);
    expect(during.body.retryAfterMs).toBe(MIN_INTERVAL_MS);

    finish(emptyAnalysis);
    expect((await first).body.pending).toBe(true);

    vi.advanceTimersByTime(MIN_INTERVAL_MS);
    await send(id, []);
    expect(llm.generateJson).toHaveBeenCalledTimes(2);
    expect(promptOf(1)).toContain("US: while busy");
  });

  it("keeps the batch pending after a Claude failure and retries it on the next call", async () => {
    const id = newMeetingId();
    llm.generateJson.mockRejectedValueOnce(new Error("overloaded"));

    const failed = await start(id, [{ speaker: "them", text: "important number 42" }]);
    // The screen shows "Claude is overloaded" from the reason.
    expect(failed.status).toBe(503);
    expect(failed.body.reason).toBe("overloaded");

    vi.advanceTimersByTime(MIN_INTERVAL_MS);
    const retried = await send(id, []);
    expect(retried.body.analyzed).toBe(true);
    expect(promptOf(1)).toContain("THEM: important number 42");
  });

  it("says why Claude failed, so the screen can name the problem", async () => {
    const cases: [unknown, number, string][] = [
      [Object.assign(new Error("invalid x-api-key"), { status: 401 }), 500, "auth"],
      [Object.assign(new Error("rate limited"), { status: 429 }), 429, "rate_limited"],
      [new Error("ANTHROPIC_API_KEY is not set. Add it to .env.local."), 500, "no_key"],
      [new Error("something odd"), 500, "failed"],
    ];
    for (const [error, status, reason] of cases) {
      llm.generateJson.mockRejectedValueOnce(error);
      const res = await start(newMeetingId(), [{ speaker: "them", text: "hello" }]);
      expect(res.status).toBe(status);
      expect(res.body.reason).toBe(reason);
    }
  });

  it("keeps sessions separate per meeting", async () => {
    const a = newMeetingId();
    const b = newMeetingId();
    await start(a, [{ speaker: "them", text: "meeting A secret" }]);
    await start(b, [{ speaker: "them", text: "meeting B secret" }]);
    expect(promptOf(1)).toContain("meeting B secret");
    expect(promptOf(1)).not.toContain("meeting A secret");
  });

  it("restarts the conversation when the client sends isFirstCall again", async () => {
    const id = newMeetingId();
    await start(id, [{ speaker: "them", text: "old meeting talk" }]);
    vi.advanceTimersByTime(MIN_INTERVAL_MS);
    await start(id, [{ speaker: "them", text: "new meeting talk" }]);
    expect(promptOf(1)).toContain("new meeting talk");
    expect(promptOf(1)).not.toContain("old meeting talk");
  });

  it("compresses long conversations with Claude before analyzing", async () => {
    const id = newMeetingId();
    const long = Array.from({ length: 10 }, (_, i) => ({ speaker: "them" as const, text: `turn ${i} ` + "word ".repeat(100) }));
    await start(id, long);
    expect(llm.generateText).toHaveBeenCalledTimes(1);
    expect(promptOf(0)).toContain("summary");
  });
});

describe("POST /api/analyze: results", () => {
  it("returns insights with server-generated ids and logs commitments", async () => {
    llm.generateJson.mockResolvedValueOnce({
      ...emptyAnalysis,
      insights: [
        { type: "commitment", text: "They agreed to net-30", tier: "interrupt", relatedEntityIds: [], sourceQuote: "net 30 works" },
        { type: "question", text: "Ask about volume", tier: "pause", relatedEntityIds: [] },
        { type: "warning", text: "3", tier: "pause", relatedEntityIds: [] },
        { type: "warning", text: "4 (over the cap)", tier: "pause", relatedEntityIds: [] },
      ],
    });
    const res = await start(newMeetingId(), [{ speaker: "them", text: "net 30 works" }]);
    expect(res.body.insights).toHaveLength(3);
    for (const insight of res.body.insights) {
      expect(insight.id).toMatch(/^[0-9a-f-]{36}$/);
    }
    expect(res.body.commitments).toEqual([
      expect.objectContaining({ text: "net 30 works", confirmed: false }),
    ]);
  });
});
