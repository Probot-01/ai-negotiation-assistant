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
});
