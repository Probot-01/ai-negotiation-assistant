import { describe, expect, it } from "vitest";
import { findQuoteSpeaker, isNearDuplicate, normalizeText } from "@/lib/agents/liveChecks";

const turns = [
  { speaker: "us" as const, text: "We'd need the price at $95k." },
  { speaker: "them" as const, text: "We can do $90k," },
  { speaker: "them" as const, text: "and we'll send the revised proposal by Friday." },
];

describe("findQuoteSpeaker", () => {
  it("finds an exact quote, ignoring case and punctuation", () => {
    expect(findQuoteSpeaker(turns, "WE'D NEED THE PRICE AT $95K")?.speaker).toBe("us");
  });

  it("matches a quote that spans two segments from the same speaker", () => {
    expect(findQuoteSpeaker(turns, "$90k, and we'll send the revised proposal")?.speaker).toBe("them");
  });

  it("tolerates a small wording difference in a longer quote", () => {
    expect(findQuoteSpeaker(turns, "we will send the revised proposal by Friday")?.speaker).toBe("them");
  });

  it("returns null for words nobody said, or an empty quote", () => {
    expect(findQuoteSpeaker(turns, "we accept your terms in full")).toBeNull();
    expect(findQuoteSpeaker(turns, "")).toBeNull();
    expect(findQuoteSpeaker(turns, undefined)).toBeNull();
  });
});

describe("isNearDuplicate", () => {
  it("flags a rewording of the same insight", () => {
    expect(isNearDuplicate("Ask what is driving the Friday deadline", "Ask them what is driving the Friday deadline?")).toBe(true);
  });

  it("keeps different insights apart", () => {
    expect(isNearDuplicate("Ask what is driving the Friday deadline", "They anchored low on price at $70k")).toBe(false);
  });
});

describe("normalizeText", () => {
  it("keeps decimals and currency but drops punctuation", () => {
    expect(normalizeText("It's $2.5M, final.")).toBe("its $2.5m final");
  });
});
