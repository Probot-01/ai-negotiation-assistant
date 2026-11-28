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
vi.mock("@/lib/rag/retrieve", () => ({ retrieveContext: rag.retrieveContext }));
vi.mock("@/lib/db/knowledgeGraph", () => ({ queryGraph: rag.queryGraph }));

import { POST } from "@/app/api/analyze/route";
import { subscribe, type LiveEvent } from "@/lib/agents/liveStream";
import { liveSessions } from "@/lib/agents/liveSessionStore";

const setup = { counterpartyCompany: "Acme", walkAwayCondition: "" };
const strategy = { openingPosition: "Anchor at 60k", redLines: ["No exclusivity"] };
const analysis = {
  insights: [],
  dealSheet: [],
  concessions: [],
  walkAway: { level: "unknown", term: "", theirOffer: "", ourLimit: "", explanation: "" },
};

let n = 0;
const newId = () => `recovery-${++n}`;

async function post(body: Record<string, unknown>) {
  const res = await POST(new NextRequest("http://localhost/api/analyze", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
  return { status: res.status, body: await res.json() };
}

/** The meeting-context block of the system prompt sent on the nth analysis. */
const systemOf = (call: number) => JSON.stringify(llm.generateJson.mock.calls[call][0].system);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-10T12:00:00Z"));
  llm.generateJson.mockReset().mockResolvedValue(analysis);
  llm.generateText.mockReset().mockResolvedValue("summary");
  rag.retrieveContext.mockReset().mockResolvedValue([]);
  rag.queryGraph.mockReset().mockReturnValue([]);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
});

describe("analyze: request validation", () => {
  it("rejects a meetingId that isn't a safe id with 400", async () => {
    const res = await post({ meetingId: "../../etc", segments: [], isFirstCall: true, context: { setup } });
    expect(res.status).toBe(400);
  });

  it("asks for the live state (409) when the session is gone and only the plan was sent", async () => {
    const res = await post({ meetingId: newId(), segments: [{ speaker: "us", text: "hi" }], context: { setup, strategy } });
    expect(res.status).toBe(409);
    expect(res.body.needsContext).toBe(true);
  });
});

describe("analyze: strategy that arrives after listening started", () => {
  it("rebuilds the prompt once with the strategy and keeps the conversation", async () => {
    const id = newId();
    const first = await post({ meetingId: id, segments: [{ speaker: "them", text: "Shall we begin?" }], isFirstCall: true, context: { setup, research: null, strategy: null } });
    expect(first.body.hasStrategy).toBe(false);
    expect(systemOf(0)).not.toContain("Anchor at 60k");

    await vi.advanceTimersByTimeAsync(8000);
    const second = await post({ meetingId: id, segments: [{ speaker: "us", text: "Yes." }], context: { setup, research: null, strategy } });
    expect(second.status).toBe(200);
    expect(second.body.hasStrategy).toBe(true);
    expect(systemOf(1)).toContain("Anchor at 60k");
    const prompt = llm.generateJson.mock.calls[1][0].prompt as string;
    expect(prompt).toContain("THEM: Shall we begin?");
    expect(prompt).toContain("US: Yes.");

    // Built once: a later plan doesn't change the (cached) prompt again.
    const promptObject = liveSessions.get(id)!.cachedSystemPrompt;
    await post({ meetingId: id, segments: [], context: { setup, strategy: { openingPosition: "Changed" } } });
    expect(liveSessions.get(id)!.cachedSystemPrompt).toBe(promptObject);
  });

  it("an empty strategy object doesn't count as having one", async () => {
    const id = newId();
    const res = await post({ meetingId: id, segments: [{ speaker: "us", text: "Hello" }], isFirstCall: true, context: { setup, strategy: {} } });
    expect(res.body.hasStrategy).toBe(false);
  });
});

describe("analyze: failed streamed analysis", () => {
  function listen(meetingId: string) {
    const events: LiveEvent[] = [];
    const stop = subscribe(meetingId, e => events.push(e));
    return { events, stop };
  }

  it("reports pending:true while the batch is requeued, and retries it without new speech", async () => {
    const id = newId();
    const { events, stop } = listen(id);
    llm.generateJson.mockRejectedValueOnce(new Error("boom"));
    const first = await post({ meetingId: id, segments: [{ speaker: "them", text: "We need 42k" }], isFirstCall: true, context: { setup } });
    expect(first.body.pending).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(events.map(e => e.type)).toEqual(["analysis-error"]);
    expect(events[0].payload).toMatchObject({ capReached: false, reason: "failed" });

    const check = await post({ meetingId: id, segments: [] });
    expect(check.body).toMatchObject({ streaming: true, pending: true });

    // The server retries on its own once the rate limit allows.
    await vi.advanceTimersByTimeAsync(8000);
    expect(llm.generateJson).toHaveBeenCalledTimes(2);
    expect(llm.generateJson.mock.calls[1][0].prompt).toContain("THEM: We need 42k");
    expect(events.map(e => e.type)).toEqual(["analysis-error", "analysis"]);

    const after = await post({ meetingId: id, segments: [] });
    expect(after.body.pending).toBe(false);
    stop();
  });

  it("stops retrying on its own after a few failures in a row", async () => {
    const id = newId();
    const { stop } = listen(id);
    llm.generateJson.mockRejectedValue(new Error("down"));
    await post({ meetingId: id, segments: [{ speaker: "them", text: "Hello there" }], isFirstCall: true, context: { setup } });
    await vi.advanceTimersByTimeAsync(60000);
    expect(llm.generateJson).toHaveBeenCalledTimes(4); // the first try and three retries
    stop();
  });
});

describe("analyze: changing who speaker 0 is (mic-only)", () => {
  it("moves the stored lines to the other side", async () => {
    const id = newId();
    await post({
      meetingId: id,
      isFirstCall: true,
      context: { setup },
      speaker0Is: "me",
      segments: [
        { speaker: "us", text: "Thanks for joining." },
        { speaker: "them", text: "Happy to be here.", voice: "1" },
        { speaker: "them", text: "I'm the CFO.", voice: "2" },
      ],
    });
    await vi.advanceTimersByTimeAsync(8000);
    await post({ meetingId: id, speaker0Is: "them", segments: [{ speaker: "us", text: "Let's start." }] });

    const turns = liveSessions.get(id)!.conversationState.recentTurns.map(t => ({ speaker: t.speaker, text: t.text, voice: t.voice }));
    expect(turns).toEqual([
      { speaker: "them", text: "Thanks for joining.", voice: "0" },
      { speaker: "us", text: "Happy to be here.", voice: undefined },
      { speaker: "them", text: "I'm the CFO.", voice: "2" },
      { speaker: "us", text: "Let's start.", voice: undefined },
    ]);
  });
});
