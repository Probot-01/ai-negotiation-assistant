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
    { task: "Send revised proposal", owner: "us", deadline: "Friday", dueDate: "2026-10-16" },
    { task: "Check budget", owner: "them", dueDate: "" },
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
