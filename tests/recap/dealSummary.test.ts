import { describe, expect, it } from "vitest";
import { formatDealForRecap } from "@/lib/recap/dealSummary";

const person = { name: "Priya, CFO", stance: "resistant" as const, caresAbout: "price certainty", updatedAt: "2026-10-10T12:00:00Z" };

describe("formatDealForRecap", () => {
  it("is empty when nothing was tracked", () => {
    expect(formatDealForRecap(undefined)).toBe("");
    expect(formatDealForRecap({ dealSheet: [], concessions: [], people: [] })).toBe("");
  });

  it("lists the people on their side with their part in the deal", () => {
    const text = formatDealForRecap({ dealSheet: [], concessions: [], people: [{ ...person, dealRole: "decision maker" }] });
    expect(text).toContain("PEOPLE ON THEIR SIDE");
    expect(text).toContain("- Priya, CFO [decision maker]: resistant, cares about price certainty");
    expect(text).not.toContain("FINAL DEAL SHEET");
  });

  it("adds the people after the deal sheet and concessions", () => {
    const text = formatDealForRecap({
      dealSheet: [{ term: "Price", category: "price", ourPosition: "$50k", theirPosition: "$42k", status: "open", updatedAt: "" }],
      concessions: [],
      people: [{ ...person, stance: "unclear", caresAbout: "" }],
    });
    expect(text.indexOf("FINAL DEAL SHEET")).toBeLessThan(text.indexOf("PEOPLE ON THEIR SIDE"));
    expect(text).toContain("- Priya, CFO: unclear\n");
  });
});
