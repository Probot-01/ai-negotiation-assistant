import { describe, expect, it } from "vitest";
import { analyzeSentiment } from "@/lib/agents/sentimentAnalyzer";

const them = (text: string) => ({ speaker: "them" as const, text });
const us = (text: string) => ({ speaker: "us" as const, text });

describe("analyzeSentiment", () => {
  it("is neutral for an empty conversation", () => {
    expect(analyzeSentiment([])).toEqual({ hedgeScore: 0, resistanceLevel: "low", enthusiasmMarkers: 0, dominantSpeaker: "balanced" });
  });

  it("scores hedging per counterparty turn, capped at 1", () => {
    expect(analyzeSentiment([them("Maybe."), them("We will sign.")]).hedgeScore).toBe(0.5);
    expect(analyzeSentiment([them("Perhaps, maybe, possibly, it depends.")]).hedgeScore).toBe(1);
  });

  it("ignores our own hedges and enthusiasm", () => {
    const signal = analyzeSentiment([us("Maybe, perhaps. Absolutely, I like that."), them("Fine.")]);
    expect(signal.hedgeScore).toBe(0);
    expect(signal.enthusiasmMarkers).toBe(0);
  });

  it("grades resistance by count: 0-1 low, 2-3 medium, 4+ high", () => {
    expect(analyzeSentiment([them("That won't work.")]).resistanceLevel).toBe("low");
    expect(analyzeSentiment([them("That won't work. That's too much.")]).resistanceLevel).toBe("medium");
    expect(
      analyzeSentiment([them("That won't work. That's too much. We can't do that. That's not possible.")]).resistanceLevel
    ).toBe("high");
  });

  it("is case-insensitive and counts repeats", () => {
    expect(analyzeSentiment([them("ABSOLUTELY. Absolutely! Definitely interested.")]).enthusiasmMarkers).toBe(3);
  });

  it("only looks at the counterparty's last 10 turns for signals", () => {
    const turns = [them("That won't work. That won't work. That won't work. That won't work.")];
    for (let i = 0; i < 10; i++) turns.push(them("Okay."));
    expect(analyzeSentiment(turns).resistanceLevel).toBe("low");
  });

  it("flags a speaker with more than 65% of the words", () => {
    expect(analyzeSentiment([us("one two three four five six seven"), them("one two three")]).dominantSpeaker).toBe("us");
    expect(analyzeSentiment([us("one"), them("one two three four")]).dominantSpeaker).toBe("them");
    expect(analyzeSentiment([us("one two three"), them("one two three")]).dominantSpeaker).toBe("balanced");
  });
});
