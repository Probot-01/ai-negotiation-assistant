import { describe, expect, it } from "vitest";
import { parseRehearsalRequest, MAX_TURN_CHARS } from "@/lib/rehearsal/validate";
import { DEMO_SETUP } from "@/lib/demo/sampleMeeting";

const ok = { setup: DEMO_SETUP, difficulty: "realistic", messages: [] };

describe("parseRehearsalRequest", () => {
  it("accepts a valid request and keeps a valid meetingId", () => {
    const r = parseRehearsalRequest({ ...ok, meetingId: "demo-123", messages: [{ role: "user", content: " hi " }] });
    expect(typeof r).not.toBe("string");
    if (typeof r === "string") return;
    expect(r.meetingId).toBe("demo-123");
    expect(r.messages).toEqual([{ role: "user", content: "hi" }]);
    expect(r.strategy).toBeNull();
  });

  it("drops an invalid meetingId instead of failing", () => {
    const r = parseRehearsalRequest({ ...ok, meetingId: "../../x" });
    expect(typeof r !== "string" && r.meetingId).toBeNull();
  });

  it("returns a readable error for bad input", () => {
    expect(parseRehearsalRequest(null)).toMatch(/JSON object/);
    expect(parseRehearsalRequest({ ...ok, difficulty: "insane" })).toMatch(/difficulty/);
    expect(parseRehearsalRequest({ ...ok, setup: { userName: "x" } })).toMatch(/userCompany/);
    expect(parseRehearsalRequest({ ...ok, messages: [{ role: "system", content: "x" }] })).toMatch(/role/);
    expect(parseRehearsalRequest({ ...ok, messages: [{ role: "user", content: "x".repeat(MAX_TURN_CHARS + 1) }] })).toMatch(/limited/);
  });

  it("rejects oversized setup fields", () => {
    expect(parseRehearsalRequest({ ...ok, setup: { ...DEMO_SETUP, userName: "x".repeat(201) } })).toMatch(/userName/);
    expect(parseRehearsalRequest({ ...ok, setup: { ...DEMO_SETUP, meetingTopic: "x".repeat(2001) } })).toMatch(/meetingTopic/);
  });

  it("rejects a strategy brief with the wrong shapes or sizes instead of crashing later", () => {
    expect(parseRehearsalRequest({ ...ok, strategy: { theirConstraints: "not a list" } })).toMatch(/theirConstraints/);
    expect(parseRehearsalRequest({ ...ok, strategy: { theirConstraints: [1, 2] } })).toMatch(/theirConstraints/);
    expect(parseRehearsalRequest({ ...ok, strategy: { redFlags: Array(21).fill("x") } })).toMatch(/redFlags/);
    expect(parseRehearsalRequest({ ...ok, strategy: { theirLikelyPosition: "x".repeat(6001) } })).toMatch(/theirLikelyPosition/);
  });

  it("keeps a valid partial strategy, strips unknown fields and drops an error brief", () => {
    const r = parseRehearsalRequest({ ...ok, strategy: { theirConstraints: ["Budget freeze"], extra: { a: 1 } } });
    expect(typeof r !== "string" && r.strategy).toEqual({ theirConstraints: ["Budget freeze"] });
    const failed = parseRehearsalRequest({ ...ok, strategy: { situationAnalysis: "[ERROR: rate limited]", theirConstraints: ["[ERROR: rate limited]"] } });
    expect(typeof failed !== "string" && failed.strategy).toBeNull();
  });

  it("checks research shape and keeps only the findings' claims", () => {
    expect(parseRehearsalRequest({ ...ok, research: { findings: [{ claim: 42 }] } })).toMatch(/findings/);
    expect(parseRehearsalRequest({ ...ok, research: { findings: Array(31).fill({ claim: "x" }) } })).toMatch(/findings/);
    const r = parseRehearsalRequest({ ...ok, research: { findings: [{ claim: "Acme cut 12% of staff", supportingSourceIds: ["s1"], confidence: "high" }], sources: "junk" } });
    expect(typeof r !== "string" && r.research?.findings.map((f) => f.claim)).toEqual(["Acme cut 12% of staff"]);
  });
});
