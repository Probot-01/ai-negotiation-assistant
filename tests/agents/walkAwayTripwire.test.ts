import { describe, expect, it } from "vitest";
import { checkTripwire, parseAmounts, parseWalkAwayLimit } from "@/lib/agents/walkAwayTripwire";

describe("parseWalkAwayLimit", () => {
  it("reads a seller's floor", () => {
    expect(parseWalkAwayLimit("Won't go below $40k per year")).toMatchObject({ amount: 40000, direction: "min" });
    expect(parseWalkAwayLimit("Minimum 12 lakh annual contract")).toMatchObject({ amount: 1200000, direction: "min" });
  });

  it("reads a buyer's ceiling", () => {
    expect(parseWalkAwayLimit("We will not pay more than $85,000")).toMatchObject({ amount: 85000, direction: "max" });
    expect(parseWalkAwayLimit("Max budget ₹2.5 crore")).toMatchObject({ amount: 25000000, direction: "max" });
  });

  it("gives up on conditions with no clear amount or direction", () => {
    expect(parseWalkAwayLimit("If they won't commit to a 2026 launch")).toBeNull();
    expect(parseWalkAwayLimit("$40k")).toBeNull();
    expect(parseWalkAwayLimit("Between $40k and $50k")).toBeNull();
    expect(parseWalkAwayLimit("")).toBeNull();
  });
});

describe("parseAmounts", () => {
  it("skips percentages, durations and counts", () => {
    expect(parseAmounts("10% off for 3 years and 200 seats").map(a => a.value)).toEqual([]);
    expect(parseAmounts("We can do $42,500 or 45k").map(a => a.value)).toEqual([42500, 45000]);
  });
});

describe("checkTripwire", () => {
  const floor = parseWalkAwayLimit("Won't go below $40k per year")!;
  const ceiling = parseWalkAwayLimit("Won't pay more than $85,000")!;

  it("fires when their offer crosses the floor or the ceiling", () => {
    expect(checkTripwire(floor, "Best we can do is $35,000.")).toMatchObject({ level: "crossed", amount: 35000 });
    expect(checkTripwire(ceiling, "The price is 90k.")).toMatchObject({ level: "crossed", amount: 90000 });
  });

  it("warns when the offer is within 10% on the safe side", () => {
    expect(checkTripwire(floor, "We could stretch to $43k")).toMatchObject({ level: "approaching" });
    expect(checkTripwire(ceiling, "We're at 80 thousand")).toMatchObject({ level: "approaching" });
  });

  it("stays quiet for safe offers and unrelated numbers", () => {
    expect(checkTripwire(floor, "$60k works for us")).toBeNull();
    expect(checkTripwire(floor, "We have 30 people and 2 offices")).toBeNull();
    expect(checkTripwire(floor, "Our revenue was $40 million last year")).toBeNull();
  });

  it("reports the worst amount in a sentence", () => {
    expect(checkTripwire(floor, "Not $50k, more like $38k")).toMatchObject({ level: "crossed", amount: 38000 });
  });
});
