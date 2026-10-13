import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeetingRecap } from "@/types/recap";
import type { MeetingSetup } from "@/types/meeting";
import type { StrategyBrief } from "@/types/strategy";

let tmpRoot: string;

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-counterparty-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

async function save(meetingId: string, company: string, opts: { contact?: string; when: string }) {
  const { saveOutcome } = await import("@/lib/db/outcomeStore");
  saveOutcome(meetingId, {
    achievedGoal: "Partially",
    finalOutcome: `Outcome of ${meetingId}`,
    lessonsLearned: `Lesson from ${meetingId}`,
    setup: { counterpartyCompany: company, counterpartyContact: opts.contact ?? "", meetingTopic: "Renewal" } as MeetingSetup,
    strategy: { theirLikelyPosition: "Hold the price" } as StrategyBrief,
    recap: { whatWorked: "Anchoring early", whatToImprove: "Ask more", commitmentsUs: [], commitmentsThem: [], actionItems: [] } as unknown as MeetingRecap,
    allowTraining: false,
  });
  // saveOutcome stamps the current time; set a known one so ordering is deterministic.
  const file = path.join(tmpRoot, "data", "outcomes", `${meetingId}.json`);
  const record = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...record, timestamp: opts.when }));
}

describe("normalizeCompany", () => {
  it("ignores case, punctuation and legal suffixes", async () => {
    const { normalizeCompany } = await import("@/lib/counterparty/history");
    expect(normalizeCompany("Trackwise, Inc.")).toBe("trackwise");
    expect(normalizeCompany("TRACKWISE")).toBe("trackwise");
    expect(normalizeCompany("The Acme Group Ltd")).toBe("acme");
    expect(normalizeCompany("Smith & Sons")).toBe("smith and sons");
    expect(normalizeCompany("Inc.")).toBe("");
  });
});

describe("getCounterpartyHistory", () => {
  it("returns earlier meetings with the same company, newest first, without the current one", async () => {
    await save("old", "Trackwise Inc.", { contact: "Jordan Lee", when: "2026-06-01T00:00:00Z" });
    await save("recent", "trackwise", { contact: "Sam Patel", when: "2026-09-01T00:00:00Z" });
    await save("other", "RouteHub", { when: "2026-09-15T00:00:00Z" });
    await save("current", "Trackwise", { when: "2026-10-01T00:00:00Z" });

    const { getCounterpartyHistory } = await import("@/lib/counterparty/history");
    const history = getCounterpartyHistory("Trackwise", "current");
    expect(history?.meetings.map((m) => m.meetingId)).toEqual(["recent", "old"]);
    expect(history?.contacts).toEqual(["Sam Patel", "Jordan Lee"]);
    expect(history?.meetings[0]).toMatchObject({ lessonsLearned: "Lesson from recent", whatWorked: "Anchoring early", predictedPosition: "Hold the price" });
  });

  it("returns null for a new counterparty or an empty name", async () => {
    await save("old", "Trackwise", { when: "2026-06-01T00:00:00Z" });
    const { getCounterpartyHistory } = await import("@/lib/counterparty/history");
    expect(getCounterpartyHistory("Brand New Co")).toBeNull();
    expect(getCounterpartyHistory("  ")).toBeNull();
    expect(getCounterpartyHistory("Trackwise", "old")).toBeNull();
  });

  it("reports open promises on both sides and their track record", async () => {
    await save("old", "Trackwise", { when: "2026-06-01T00:00:00Z" });
    const { saveFollowUpsFromRecap, setFollowUpStatus } = await import("@/lib/followups/store");
    const items = saveFollowUpsFromRecap("old", "Renewal", [
      { task: "Send the SLA draft", owner: "Jordan", side: "them" },
      { task: "Share the usage report", owner: "Jordan", side: "them" },
      { task: "Confirm the budget", owner: "Saad", side: "us" },
    ]);
    setFollowUpStatus("old", items[0].id, "done");
    // Follow-ups from a different company's meeting stay out.
    await save("other", "RouteHub", { when: "2026-06-02T00:00:00Z" });
    saveFollowUpsFromRecap("other", "Other", [{ task: "Unrelated", owner: "x", side: "them" }]);

    const { getCounterpartyHistory } = await import("@/lib/counterparty/history");
    const history = getCounterpartyHistory("Trackwise");
    expect(history?.theirTrackRecord).toEqual({ delivered: 1, total: 2 });
    expect(history?.openFromThem.map((f) => f.task)).toEqual(["Share the usage report"]);
    expect(history?.openFromUs.map((f) => f.task)).toEqual(["Confirm the budget"]);
  });
});

describe("GET /api/counterparty", () => {
  it("validates input and returns null history for unknown companies", async () => {
    const { GET } = await import("@/app/api/counterparty/route");
    expect((await GET(new Request("http://x/api/counterparty"))).status).toBe(400);
    expect((await GET(new Request("http://x/api/counterparty?company=A&exclude=../etc"))).status).toBe(400);
    const res = await GET(new Request("http://x/api/counterparty?company=Nobody"));
    expect(res.status).toBe(200);
    expect((await res.json()).history).toBeNull();
  });
});
