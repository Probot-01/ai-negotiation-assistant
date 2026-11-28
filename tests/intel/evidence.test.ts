import { describe, expect, it } from "vitest";
import { EvidenceChecker, normalizeForMatch, quoteFound } from "@/lib/intel/evidence";

const transcript = [
  "Me: What is driving your timeline?",
  "Counterparty (Priya, CFO): Honestly, our budget closes Friday and we can do 42k, maybe a bit more if the rollout is phased.",
  "Me: We need 50k.",
].join("\n");
const corpus = normalizeForMatch(transcript);

describe("quoteFound", () => {
  it("finds an exact quote despite case, punctuation and curly quotes", () => {
    expect(quoteFound("Our budget closes Friday, and we can do 42K", corpus)).toBe(true);
    expect(quoteFound("“our budget closes friday”", corpus)).toBe(true);
  });

  it("accepts a quote that carries the speaker label", () => {
    expect(quoteFound("Counterparty (Priya, CFO): our budget closes Friday", corpus)).toBe(true);
  });

  it("checks each piece around an ellipsis", () => {
    expect(quoteFound("our budget closes Friday ... if the rollout is phased", corpus)).toBe(true);
    expect(quoteFound("our budget closes Friday ... if the board approves it", corpus)).toBe(false);
  });

  it("rejects a paraphrase", () => {
    expect(quoteFound("their budget ends on Friday", corpus)).toBe(false);
  });

  it("matches a short quote only as whole words", () => {
    expect(quoteFound("42k", corpus)).toBe(true);
    expect(quoteFound("2k", corpus)).toBe(false);
    expect(quoteFound("", corpus)).toBe(false);
  });
});

describe("EvidenceChecker", () => {
  const checker = new EvidenceChecker({ transcript, document: "Clause 7: either party may terminate with 30 days notice." });

  it("checks the named source first, then the others", () => {
    expect(checker.check("document", "either party may terminate with 30 days notice")).toBe(true);
    expect(checker.check("document", "our budget closes Friday")).toBe(true);
    expect(checker.check("transcript", "the contract renews automatically")).toBe(false);
  });

  it("treats an unknown source as any source", () => {
    expect(checker.check("past_meeting", "we can do 42k")).toBe(true);
  });
});
