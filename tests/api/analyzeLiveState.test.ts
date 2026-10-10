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
import { clearLiveSession } from "@/lib/agents/liveSessionStore";

const MIN_INTERVAL_MS = 8000;
const context = { setup: { counterpartyCompany: "Acme", walkAwayCondition: "Below $40k per year" } };
const unknownWalkAway = { level: "unknown", term: "", theirOffer: "", ourLimit: "", explanation: "" };

const analysis = (over: Record<string, unknown> = {}) => ({
  insights: [],
  dealSheet: [],
  concessions: [],
  walkAway: unknownWalkAway,
  ...over,
});

const insight = (over: Record<string, unknown>) => ({
  type: "question",
  text: "Ask what is driving their Friday deadline",
  tier: "pause",
  relatedEntityIds: [],
  speaker: "none",
  sourceQuote: "",
  ...over,
});

let idCounter = 0;
const newMeetingId = () => `live-state-${++idCounter}`;

async function analyze(body: Record<string, unknown>) {
  const req = new NextRequest("http://localhost:3000/api/analyze", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  const res = await POST(req);
  return { status: res.status, body: await res.json() };
}

type Segment = { speaker: "us" | "them"; text: string };
const start = (meetingId: string, segments: Segment[]) => analyze({ meetingId, segments, isFirstCall: true, context });
const send = (meetingId: string, segments: Segment[]) => analyze({ meetingId, segments });
const later = () => vi.advanceTimersByTime(MIN_INTERVAL_MS);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-10T12:00:00Z"));
  llm.generateJson.mockReset().mockResolvedValue(analysis());
  llm.generateText.mockReset().mockResolvedValue("summary");
  rag.retrieveContext.mockReset().mockResolvedValue([]);
  rag.queryGraph.mockReset().mockReturnValue([]);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
});

describe("commitments", () => {
  it("takes the speaker from the transcript when the quote is found there", async () => {
    llm.generateJson.mockResolvedValueOnce(analysis({
      insights: [insight({
        type: "commitment",
        tier: "interrupt",
        text: "They committed to a revised proposal by Friday",
        speaker: "them",
        sourceQuote: "I'll send the revised proposal by Friday",
      })],
    }));
    const res = await start(newMeetingId(), [
      { speaker: "them", text: "Fine." },
      { speaker: "us", text: "Great, I'll send the revised proposal by Friday." },
    ]);
    expect(res.body.commitments).toHaveLength(1);
    expect(res.body.commitments[0]).toMatchObject({
      speaker: "us",
      text: "I'll send the revised proposal by Friday",
      quoteVerified: true,
    });
    expect(res.body.insights[0].sourceQuote).toBe("I'll send the revised proposal by Friday");
  });

  it("keeps an unmatched commitment but marks it unverified and hides the quote", async () => {
    llm.generateJson.mockResolvedValueOnce(analysis({
      insights: [insight({
        type: "commitment",
        tier: "interrupt",
        text: "They agreed to waive the setup fee",
        speaker: "them",
        sourceQuote: "we will waive the setup fee entirely",
      })],
    }));
    const res = await start(newMeetingId(), [{ speaker: "them", text: "Let me check on fees." }]);
    expect(res.body.commitments[0]).toMatchObject({ speaker: "them", text: "They agreed to waive the setup fee", quoteVerified: false });
    expect(res.body.insights[0].sourceQuote).toBeUndefined();
  });
});

describe("insight filtering", () => {
  it("drops malformed insights and repeats of ones already shown", async () => {
    const id = newMeetingId();
    llm.generateJson.mockResolvedValueOnce(analysis({
      insights: [insight({}), insight({ text: "short" }), insight({ type: "bogus", text: "Something with an invalid type" })],
    }));
    const first = await start(id, [{ speaker: "them", text: "We need this by Friday." }]);
    expect(first.body.insights).toHaveLength(1);

    later();
    llm.generateJson.mockResolvedValueOnce(analysis({
      insights: [insight({ text: "Ask them what is driving their Friday deadline?" })],
    }));
    const second = await send(id, [{ speaker: "them", text: "Friday is firm." }]);
    expect(second.body.analyzed).toBe(true);
    expect(second.body.insights).toHaveLength(0);
    expect(llm.generateJson.mock.calls[1][0].prompt).toContain("Ask what is driving their Friday deadline");
  });
});

describe("deal sheet and concessions", () => {
  it("keeps terms the model leaves out and only moves updatedAt on a change", async () => {
    const id = newMeetingId();
    llm.generateJson.mockResolvedValueOnce(analysis({
      dealSheet: [
        { term: "Price", category: "price", ourPosition: "$50k", theirPosition: "$35k", status: "open" },
        { term: "Timeline", category: "timeline", ourPosition: "March", theirPosition: "March", status: "agreed" },
      ],
    }));
    const first = await start(id, [{ speaker: "them", text: "$35k, March start." }]);
    expect(first.body.dealSheet).toHaveLength(2);

    later();
    llm.generateJson.mockResolvedValueOnce(analysis({
      dealSheet: [{ term: "price", category: "price", ourPosition: "$50k", theirPosition: "$42k", status: "converging" }],
    }));
    const second = await send(id, [{ speaker: "them", text: "We could go to $42k." }]);
    const byTerm = Object.fromEntries(second.body.dealSheet.map((t: { term: string }) => [t.term.toLowerCase(), t]));
    expect(byTerm.price.theirPosition).toBe("$42k");
    expect(byTerm.price.updatedAt).not.toBe(first.body.dealSheet[0].updatedAt);
    expect(byTerm.timeline.updatedAt).toBe(first.body.dealSheet[1].updatedAt);
  });

  it("logs new concessions once, with the speaker from the transcript", async () => {
    const id = newMeetingId();
    const concession = { side: "them", term: "Price", from: "$35k", to: "$42k", inReturn: "", quote: "We could go to $42k" };
    llm.generateJson.mockResolvedValueOnce(analysis({ concessions: [concession, concession] }));
    const first = await start(id, [{ speaker: "them", text: "We could go to $42k." }]);
    expect(first.body.concessions).toHaveLength(1);
    expect(first.body.concessions[0]).toMatchObject({ side: "them", to: "$42k", quote: "We could go to $42k" });

    later();
    llm.generateJson.mockResolvedValueOnce(analysis({ concessions: [concession] }));
    const second = await send(id, [{ speaker: "us", text: "Let me think." }]);
    expect(second.body.concessions).toHaveLength(1);
  });
});

describe("walk-away status", () => {
  it("returns the model's level and keeps its time until the level changes", async () => {
    const id = newMeetingId();
    const crossed = { level: "crossed", term: "Price", theirOffer: "$35k", ourLimit: "$40k", explanation: "Below our floor." };
    llm.generateJson.mockResolvedValueOnce(analysis({ walkAway: crossed }));
    const first = await start(id, [{ speaker: "them", text: "$35k is our number." }]);
    expect(first.body.walkAway).toMatchObject({ level: "crossed", theirOffer: "$35k" });
    expect(llm.generateJson.mock.calls[0][0].prompt).toContain("Below $40k per year");

    vi.advanceTimersByTime(MIN_INTERVAL_MS + 1000);
    llm.generateJson.mockResolvedValueOnce(analysis({ walkAway: { ...crossed, explanation: "Still below." } }));
    const second = await send(id, [{ speaker: "them", text: "Still $35k." }]);
    expect(second.body.walkAway.updatedAt).toBe(first.body.walkAway.updatedAt);
  });
});

describe("instant walk-away check", () => {
  it("raises the level as soon as they say a number past the limit, before the AI runs", async () => {
    const id = newMeetingId();
    await start(id, [{ speaker: "them", text: "Hello." }]);
    const res = await send(id, [{ speaker: "them", text: "Honestly, $35k is our number." }]);
    expect(res.body.analyzed).toBe(false);
    expect(res.body.walkAway).toMatchObject({ level: "crossed", theirOffer: "$35k" });
    expect(llm.generateJson).toHaveBeenCalledTimes(1);
  });

  it("ignores our own numbers and doesn't lower a crossed level", async () => {
    const id = newMeetingId();
    await start(id, [{ speaker: "us", text: "We were thinking $30k." }]);
    const ours = await send(id, [{ speaker: "us", text: "Or even $32k." }]);
    expect(ours.body.walkAway.level).toBe("unknown");

    await send(id, [{ speaker: "them", text: "$35k." }]);
    const res = await send(id, [{ speaker: "them", text: "Maybe $43k at a stretch." }]);
    expect(res.body.walkAway.level).toBe("crossed");
  });
});

describe("resuming after the server lost the session", () => {
  const resume = {
    turns: [{ speaker: "them", text: "Our budget is $42k." }],
    dealSheet: [{ term: "Price", category: "price", ourPosition: "$50k", theirPosition: "$42k", status: "open", updatedAt: "2026-10-10T11:00:00.000Z" }],
    walkAway: null,
    concessions: [],
    commitments: [{ id: "c1", speaker: "them", text: "Proposal by Friday", timestamp: "2026-10-10T11:00:00.000Z", confirmed: true }],
    insightTexts: ["Ask what is driving their Friday deadline"],
  };

  it("seeds the new session from the browser's state", async () => {
    const id = newMeetingId();
    const res = await analyze({ meetingId: id, segments: [{ speaker: "us", text: "Where were we?" }], context: { ...context, resume } });
    expect(res.status).toBe(200);
    expect(res.body.dealSheet[0].term).toBe("Price");
    expect(res.body.commitments[0].id).toBe("c1");
    const prompt = llm.generateJson.mock.calls[0][0].prompt as string;
    expect(prompt).toContain("THEM: Our budget is $42k.");
    expect(prompt).toContain("Ask what is driving their Friday deadline");
  });

  it("ignores resume state when the client starts a fresh session", async () => {
    const res = await analyze({ meetingId: newMeetingId(), segments: [{ speaker: "us", text: "Hello" }], isFirstCall: true, context: { ...context, resume } });
    expect(res.body.dealSheet).toEqual([]);
    expect(res.body.commitments).toEqual([]);
  });
});

describe("clearLiveSession", () => {
  it("drops the session so the next call needs the meeting plan again", async () => {
    const id = newMeetingId();
    await start(id, [{ speaker: "them", text: "hello" }]);
    expect(clearLiveSession(id)).toBe(true);
    const res = await send(id, [{ speaker: "them", text: "still there?" }]);
    expect(res.status).toBe(409);
  });
});
