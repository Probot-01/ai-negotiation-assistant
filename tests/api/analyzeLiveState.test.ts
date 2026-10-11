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

describe("named speakers on their side", () => {
  const people = { "1": "Priya, CFO", "2": "Raj, Procurement" };
  const segments = [
    { speaker: "them", text: "We can't go above 18 lakh this year.", voice: "1" },
    { speaker: "them", text: "I'll send the vendor form by Monday.", voice: "2" },
  ];

  it("labels their lines with the names the user gave and asks the coach to use them", async () => {
    await analyze({ meetingId: newMeetingId(), segments, isFirstCall: true, context, speakerNames: people });
    const prompt = llm.generateJson.mock.calls[0][0].prompt as string;
    expect(prompt).toContain("THEM (Priya, CFO): We can't go above 18 lakh this year.");
    expect(prompt).toContain("THEM (Raj, Procurement): I'll send the vendor form by Monday.");
    expect(prompt).toContain("PEOPLE ON THEIR SIDE: Priya, CFO; Raj, Procurement");
  });

  it("applies a name given later to lines already said", async () => {
    const id = newMeetingId();
    await analyze({ meetingId: id, segments, isFirstCall: true, context });
    expect(llm.generateJson.mock.calls[0][0].prompt).toContain("THEM: We can't go above 18 lakh");
    later();
    await analyze({ meetingId: id, segments: [{ speaker: "us", text: "Understood." }], speakerNames: { "1": "Priya, CFO" } });
    expect(llm.generateJson.mock.calls[1][0].prompt).toContain("THEM (Priya, CFO): We can't go above 18 lakh");
  });

  it("tags commitments and concessions with the voice that said them", async () => {
    llm.generateJson.mockResolvedValueOnce(analysis({
      insights: [insight({
        type: "commitment",
        tier: "interrupt",
        text: "Raj will send the vendor form by Monday",
        speaker: "them",
        sourceQuote: "I'll send the vendor form by Monday",
      })],
      concessions: [{ side: "them", term: "Price", from: "", to: "18 lakh", inReturn: "", quote: "We can't go above 18 lakh this year" }],
    }));
    const res = await analyze({ meetingId: newMeetingId(), segments, isFirstCall: true, context, speakerNames: people });
    expect(res.body.commitments[0]).toMatchObject({ speaker: "them", speakerVoice: "2", quoteVerified: true });
    expect(res.body.concessions[0]).toMatchObject({ side: "them", voice: "1" });
  });

  it("keeps who stated their position only when it is a name the user gave", async () => {
    const term = { category: "price", ourPosition: "", status: "open" };
    llm.generateJson.mockResolvedValueOnce(analysis({
      dealSheet: [
        { ...term, term: "Price", theirPosition: "18 lakh", theirSpeaker: "Priya" },
        { ...term, term: "Timeline", theirPosition: "Q3", theirSpeaker: "Someone invented" },
      ],
    }));
    const res = await analyze({ meetingId: newMeetingId(), segments, isFirstCall: true, context, speakerNames: people });
    expect(res.body.dealSheet.find((t: { term: string }) => t.term === "Price").theirSpeaker).toBe("Priya, CFO");
    expect(res.body.dealSheet.find((t: { term: string }) => t.term === "Timeline").theirSpeaker).toBeUndefined();
  });

  it("gives the coach each person's part in the deal", async () => {
    await analyze({
      meetingId: newMeetingId(), segments, isFirstCall: true, context,
      speakerNames: people, speakerRoles: { "1": "decision maker", "2": "blocker" },
    });
    const prompt = llm.generateJson.mock.calls[0][0].prompt as string;
    expect(prompt).toContain("PEOPLE ON THEIR SIDE: Priya, CFO [decision maker]; Raj, Procurement [blocker]");
  });

  it("rejects a deal role that isn't one of the four", async () => {
    const res = await analyze({
      meetingId: newMeetingId(), segments, isFirstCall: true, context,
      speakerNames: people, speakerRoles: { "1": "boss" },
    });
    expect(res.status).toBe(400);
  });

  it("keeps a read of each named person, drops invented people and keeps the time while the stance holds", async () => {
    const id = newMeetingId();
    llm.generateJson.mockResolvedValueOnce(analysis({
      people: [
        { name: "Priya", stance: "resistant", caresAbout: "staying under budget" },
        { name: "Someone invented", stance: "supportive", caresAbout: "x" },
      ],
    }));
    const first = await analyze({ meetingId: id, segments, isFirstCall: true, context, speakerNames: people, speakerRoles: { "1": "decision maker" } });
    expect(first.body.people).toEqual([
      { name: "Priya, CFO", dealRole: "decision maker", stance: "resistant", caresAbout: "staying under budget", updatedAt: "2026-10-10T12:00:00.000Z" },
    ]);

    later();
    llm.generateJson.mockResolvedValueOnce(analysis({
      people: [{ name: "Priya, CFO", stance: "resistant", caresAbout: "a three-year price lock" }],
    }));
    const second = await analyze({ meetingId: id, segments: [{ speaker: "us", text: "We can lock it." }], speakerNames: people });
    expect(llm.generateJson.mock.calls[1][0].prompt).toContain("Priya, CFO: resistant, cares about staying under budget");
    expect(second.body.people[0]).toMatchObject({ caresAbout: "a three-year price lock", updatedAt: "2026-10-10T12:00:00.000Z" });
  });

  it("stops showing a read once the user renames the person", async () => {
    const id = newMeetingId();
    llm.generateJson.mockResolvedValueOnce(analysis({ people: [{ name: "Priya, CFO", stance: "neutral", caresAbout: "" }] }));
    await analyze({ meetingId: id, segments, isFirstCall: true, context, speakerNames: people });
    const res = await analyze({ meetingId: id, segments: [], speakerNames: { "1": "Priya, VP Finance" } });
    expect(res.body.people).toEqual([]);
  });

  it("rejects an oversized speaker list", async () => {
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [String(i), `Person ${i}`]));
    const res = await analyze({ meetingId: newMeetingId(), segments, isFirstCall: true, context, speakerNames: many });
    expect(res.status).toBe(400);
  });
});

describe("state version", () => {
  it("goes up when an analysis or the walk-away check changes the live state, so late snapshots can be ignored", async () => {
    const id = newMeetingId();
    const first = await start(id, [{ speaker: "them", text: "Hello." }]);
    const v1 = first.body.version as number;
    expect(typeof v1).toBe("number");
    const idle = await send(id, []);
    expect(idle.body.version).toBe(v1);
    const tripped = await send(id, [{ speaker: "them", text: "Best we can do is $30k per year." }]);
    expect(tripped.body.walkAway.level).toBe("crossed");
    expect(tripped.body.version).toBeGreaterThan(v1);
  });
});
