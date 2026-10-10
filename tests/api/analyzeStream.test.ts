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
import { GET } from "@/app/api/analyze/stream/route";
import { subscribe, type LiveEvent } from "@/lib/agents/liveStream";
import { clearLiveSession } from "@/lib/agents/liveSessionStore";
import { currentMeetingId } from "@/lib/observability/usage";

const context = { setup: { walkAwayCondition: "" } };
const tip = { type: "question", text: "Ask what is driving their Friday deadline", tier: "pause", relatedEntityIds: [], speaker: "none", sourceQuote: "" };
const analysis = (insights: unknown[] = []) => ({
  insights,
  dealSheet: [],
  concessions: [],
  walkAway: { level: "unknown", term: "", theirOffer: "", ourLimit: "", explanation: "" },
});

let n = 0;
const newId = () => `stream-${++n}`;

async function post(body: Record<string, unknown>) {
  const res = await POST(new NextRequest("http://localhost/api/analyze", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
  return { status: res.status, body: await res.json() };
}
const start = (meetingId: string, text = "hello") => post({ meetingId, segments: [{ speaker: "them", text }], isFirstCall: true, context });
const send = (meetingId: string, text: string) => post({ meetingId, segments: [{ speaker: "them", text }] });

function listen(meetingId: string) {
  const events: LiveEvent[] = [];
  const stop = subscribe(meetingId, e => events.push(e));
  return { events, stop };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-10T12:00:00Z"));
  llm.generateJson.mockReset().mockResolvedValue(analysis([tip]));
  llm.generateText.mockReset().mockResolvedValue("summary");
  rag.retrieveContext.mockReset().mockResolvedValue([]);
  rag.queryGraph.mockReset().mockReturnValue([]);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
});

describe("analyze with an open stream", () => {
  it("answers at once and pushes the analysis to the stream when it's ready", async () => {
    const id = newId();
    const { events, stop } = listen(id);
    const res = await start(id);
    expect(res.body).toMatchObject({ analyzed: false, streaming: true, insights: [] });

    await vi.advanceTimersByTimeAsync(0);
    expect(llm.generateJson).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("analysis");
    expect((events[0].payload as { insights: { text: string }[] }).insights[0].text).toBe(tip.text);
    stop();
  });

  it("still waits 8 s between analyses, then covers everything said meanwhile", async () => {
    const id = newId();
    const { events, stop } = listen(id);
    await start(id);
    await vi.advanceTimersByTimeAsync(0);

    llm.generateJson.mockResolvedValue(analysis([]));
    await send(id, "We can do 42k.");
    await send(id, "Final answer.");
    await vi.advanceTimersByTimeAsync(7000);
    expect(llm.generateJson).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(llm.generateJson).toHaveBeenCalledTimes(2);
    const prompt = llm.generateJson.mock.calls[1][0].prompt as string;
    expect(prompt).toContain("THEM: We can do 42k.");
    expect(prompt).toContain("THEM: Final answer.");
    expect(events).toHaveLength(2);
    stop();
  });

  it("counts the analysis toward the meeting's AI usage", async () => {
    const id = newId();
    let seen: string | undefined;
    llm.generateJson.mockImplementation(async () => {
      seen = currentMeetingId();
      return analysis();
    });
    const { stop } = listen(id);
    await start(id);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toBe(id);
    stop();
  });

  it("hands insights to the next request if the stream closed before they were ready", async () => {
    const id = newId();
    const { stop } = listen(id);
    await start(id);
    stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(llm.generateJson).toHaveBeenCalledTimes(1);

    const res = await send(id, "still there?");
    expect(res.body.streaming).toBeUndefined();
    expect(res.body.insights.map((i: { text: string }) => i.text)).toEqual([tip.text]);
  });

  it("reports a failed analysis on the stream and keeps the speech for the next try", async () => {
    const id = newId();
    const { events, stop } = listen(id);
    llm.generateJson.mockRejectedValueOnce(new Error("boom"));
    await start(id, "important number 42");
    await vi.advanceTimersByTimeAsync(0);
    expect(events[0].type).toBe("analysis-error");

    await vi.advanceTimersByTimeAsync(8000);
    await send(id, "and more");
    await vi.advanceTimersByTimeAsync(0);
    expect(llm.generateJson.mock.calls[1][0].prompt).toContain("THEM: important number 42");
    stop();
  });

  it("cancels a scheduled analysis when the meeting's data is deleted", async () => {
    const id = newId();
    const { stop } = listen(id);
    await start(id);
    clearLiveSession(id);
    await vi.advanceTimersByTimeAsync(10000);
    expect(llm.generateJson).not.toHaveBeenCalled();
    stop();
  });
});

describe("GET /api/analyze/stream", () => {
  it("rejects a bad meetingId", async () => {
    const res = await GET(new NextRequest("http://localhost/api/analyze/stream?meetingId=../x"));
    expect(res.status).toBe(400);
  });

  it("streams a ready event, then each analysis as it finishes", async () => {
    const id = newId();
    const controller = new AbortController();
    const res = await GET(new NextRequest(`http://localhost/api/analyze/stream?meetingId=${id}`, { signal: controller.signal }));
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const read = async () => decoder.decode((await reader.read()).value);

    expect(await read()).toBe("event: ready\ndata: {}\n\n");
    await start(id);
    await vi.advanceTimersByTimeAsync(0);
    const chunk = await read();
    expect(chunk.startsWith("event: analysis\ndata: ")).toBe(true);
    expect(chunk).toContain(tip.text);
    controller.abort();
  });
});
