import { beforeEach, describe, expect, it, vi } from "vitest";

const llm = vi.hoisted(() => ({ generateJson: vi.fn() }));
vi.mock("@/lib/llm", () => ({ SMART_MODEL: "smart-model", generateJson: llm.generateJson }));

import { RecapAgent, buildCoachingScore, normalizeRecap, parseTranscriptLines } from "@/lib/agents/RecapAgent";
import type { MeetingSetup } from "@/types/meeting";
import type { StrategyBrief } from "@/types/strategy";

const transcript = [
  "Me: What is driving your timeline? How do you decide?",
  "Counterparty: Our budget closes Friday and we can do 42k.",
  "Me: We need 50k.",
].join("\n");

const fullRecap = {
  outcome: "They offered 42k; we held at 50k and agreed to talk again Friday after their budget review.",
  commitmentsUs: [],
  commitmentsThem: [],
  actionItems: [
    { task: "Send revised proposal", owner: "us", side: "us", deadline: "Friday", dueDate: "2026-10-16" },
    { task: "Check budget", owner: "them", side: "sideways", dueDate: "" },
  ],
  keyMoments: ["They revealed the Friday budget close"],
  whatWorked: "Holding at 50k as the brief recommended kept the anchor high.",
  whatToImprove: "We could have asked what else they could offer before restating the price.",
  nextSteps: ["Prepare a 46k option with a longer term"],
  followUpEmail: "Hi team, thanks for the time today. ".repeat(5),
  coaching: [
    { dimension: "walkAway", score: 5, evidence: "Never tested." },
    { dimension: "plan", score: 4, evidence: "Held the anchor." },
    { dimension: "listening", score: 9, evidence: "Asked about the timeline." },
    { dimension: "plan", score: 1, evidence: "duplicate, ignored" },
  ],
};

beforeEach(() => {
  llm.generateJson.mockReset().mockResolvedValue(fullRecap);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("parseTranscriptLines", () => {
  it("reads Me/Counterparty lines and skips anything else", () => {
    expect(parseTranscriptLines(transcript + "\nnoise\nMe:   ")).toEqual([
      { speaker: "us", text: "What is driving your timeline? How do you decide?" },
      { speaker: "them", text: "Our budget closes Friday and we can do 42k." },
      { speaker: "us", text: "We need 50k." },
    ]);
  });
});

describe("RecapAgent", () => {
  it("adds a coaching score with measured talk stats and gives the model the meeting date", async () => {
    const recap = await new RecapAgent().run({} as MeetingSetup, transcript, {} as StrategyBrief, [], "2026-10-10");
    const prompt = llm.generateJson.mock.calls[0][0].prompt as string;
    expect(prompt).toContain("MEETING DATE: 2026-10-10");
    expect(prompt).toContain("Questions we asked: 2 (2 open)");

    expect(recap.coachingScore?.dimensions.map(d => [d.dimension, d.score])).toEqual([
      ["plan", 4],
      ["listening", 5],
      ["walkAway", 5],
    ]);
    expect(recap.coachingScore?.overall).toBe(93);
    expect(recap.coachingScore?.talk.questions).toBe(2);
    expect(recap).not.toHaveProperty("coaching");
  });

  it("keeps valid due dates only", async () => {
    const recap = await new RecapAgent().run({} as MeetingSetup, transcript, {} as StrategyBrief, []);
    expect(recap.actionItems[0].dueDate).toBe("2026-10-16");
    expect(recap.actionItems[1]).not.toHaveProperty("dueDate");
  });

  it("keeps which side owes each action item, dropping anything but us or them", async () => {
    const recap = await new RecapAgent().run({} as MeetingSetup, transcript, {} as StrategyBrief, []);
    expect(recap.actionItems[0].side).toBe("us");
    expect(recap.actionItems[1]).not.toHaveProperty("side");
  });
});

describe("normalizeRecap and buildCoachingScore", () => {
  it("fills missing fields so the recap page can't crash", () => {
    const r = normalizeRecap({ outcome: "x" } as never);
    expect(r.actionItems).toEqual([]);
    expect(r.keyMoments).toEqual([]);
    expect(r.followUpEmail).toBe("");
  });

  it("returns no score when the model gave none", () => {
    expect(buildCoachingScore([], { usShare: 0, questions: 0, openQuestions: 0 })).toBeUndefined();
  });
});

describe("parseTranscriptLines with named speakers", () => {
  it("reads 'Counterparty (Priya, CFO):' lines as their side", () => {
    expect(parseTranscriptLines("Me: Hello\nCounterparty (Priya, CFO): Hi\nCounterparty (Speaker 2): Hey")).toEqual([
      { speaker: "us", text: "Hello" },
      { speaker: "them", text: "Hi" },
      { speaker: "them", text: "Hey" },
    ]);
  });
});

describe("RecapAgent with the live deal", () => {
  it("gives the model the final terms and the concession tally", async () => {
    await new RecapAgent().run({} as MeetingSetup, transcript, {} as StrategyBrief, [], "2026-10-10", {
      dealSheet: [
        { term: "Price", category: "price", ourPosition: "50k", theirPosition: "42k", theirSpeaker: "Priya, CFO", status: "open", updatedAt: "" },
        { term: "Term length", category: "timeline", ourPosition: "12 months", theirPosition: "12 months", status: "agreed", updatedAt: "" },
      ],
      concessions: [
        { id: "1", side: "us", term: "Price", from: "55k", to: "50k", inReturn: "", timestamp: "" },
        { id: "2", side: "them", term: "Price", from: "38k", to: "42k", inReturn: "faster signature", timestamp: "" },
      ],
    });
    const prompt = llm.generateJson.mock.calls[0][0].prompt as string;
    expect(prompt).toContain("FINAL DEAL SHEET");
    expect(prompt).toContain("- Price [open] us: 50k | them: 42k (Priya, CFO)");
    expect(prompt).toContain("- Term length [agreed] us: 12 months | them: 12 months");
    expect(prompt).toContain("we gave 1, 1 with nothing back; they gave 1");
    expect(prompt).toContain("- WE moved on Price: 55k -> 50k (nothing in return)");
    expect(prompt).toContain("- THEY moved on Price: 38k -> 42k (in return: faster signature)");
  });

  it("leaves the deal sections out when nothing was tracked", async () => {
    await new RecapAgent().run({} as MeetingSetup, transcript, {} as StrategyBrief, [], "2026-10-10", { dealSheet: [], concessions: [] });
    expect(llm.generateJson.mock.calls[0][0].prompt).not.toContain("FINAL DEAL SHEET");
  });
});
