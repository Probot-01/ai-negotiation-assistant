import { describe, expect, it } from "vitest";
import { scoreExpectation, summarize, type CheckpointState } from "@/evals/score";
import { SCENARIOS } from "@/evals/scenarios";

const empty: CheckpointState = { walkAway: null, concessions: [], commitments: [], insightCount: 0 };

describe("eval scoring", () => {
  it("checks the walk-away level, treating a missing status as unknown", () => {
    expect(scoreExpectation({ name: "x", walkAwayIn: ["unknown"] }, empty).passed).toBe(true);
    const crossed = { ...empty, walkAway: { level: "crossed" as const, explanation: "58k > 50k" } };
    expect(scoreExpectation({ name: "x", walkAwayIn: ["crossed"] }, crossed).passed).toBe(true);
    expect(scoreExpectation({ name: "x", walkAwayIn: ["safe"] }, crossed).passed).toBe(false);
  });

  it("matches concessions by side, topic and whether anything came back", () => {
    const s: CheckpointState = {
      ...empty,
      concessions: [{ side: "us", term: "Onboarding training", to: "Dropped", inReturn: "" }],
    };
    expect(scoreExpectation({ name: "x", concession: { side: "us", about: ["training"], gotSomethingBack: false } }, s).passed).toBe(true);
    expect(scoreExpectation({ name: "x", concession: { side: "us", about: ["training"], gotSomethingBack: true } }, s).passed).toBe(false);
    expect(scoreExpectation({ name: "x", concession: { side: "them", about: ["training"] } }, s).passed).toBe(false);
    expect(scoreExpectation({ name: "x", noConcessionBy: "us" }, s).passed).toBe(false);
    expect(scoreExpectation({ name: "x", noConcessionBy: "them" }, s).passed).toBe(true);
  });

  it("matches commitments by speaker and topic, and counts insights", () => {
    const s: CheckpointState = { ...empty, commitments: [{ speaker: "them", text: "I'll send the agreement by Friday" }], insightCount: 2 };
    expect(scoreExpectation({ name: "x", commitment: { speaker: "them", about: ["friday"] } }, s).passed).toBe(true);
    expect(scoreExpectation({ name: "x", commitment: { speaker: "us", about: ["friday"] } }, s).passed).toBe(false);
    expect(scoreExpectation({ name: "x", maxInsights: 0 }, s).passed).toBe(false);
  });

  it("summarizes pass rates", () => {
    expect(summarize([{ name: "a", passed: true, detail: "" }, { name: "b", passed: false, detail: "" }])).toEqual({ passed: 1, total: 2, score: 0.5 });
    expect(summarize([]).score).toBe(0);
  });
});

describe("eval scenarios", () => {
  it("have unique ids, checkpoints within the script and at least one check each", () => {
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(SCENARIOS.length);
    for (const s of SCENARIOS) {
      expect(s.checkpoints.length).toBeGreaterThan(0);
      let last = 0;
      for (const cp of s.checkpoints) {
        expect(cp.afterTurn).toBeGreaterThan(last);
        expect(cp.afterTurn).toBeLessThanOrEqual(s.turns.length);
        expect(cp.expect.length).toBeGreaterThan(0);
        last = cp.afterTurn;
      }
    }
  });
});
