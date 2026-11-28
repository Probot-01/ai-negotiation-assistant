import { beforeEach, describe, expect, it, vi } from "vitest";

const llm = vi.hoisted(() => ({ generateJson: vi.fn() }));
vi.mock("@/lib/llm", () => ({ SMART_MODEL: "smart-model", generateJson: llm.generateJson }));

import { IntelAgent, buildIntelPrompt, buildIntelSystem, type IntelInput } from "@/lib/agents/intelAgent";
import type { IntelContext } from "@/lib/intel/context";

const transcript = [
  "Me: What is driving your timeline?",
  "Counterparty (Priya, CFO): Our budget closes Friday and we can do 42k.",
  "Me: We need 50k.",
  "Counterparty (Priya, CFO): Our board also wants the rollout done before the audit in March.",
].join("\n");

const context: IntelContext = {
  history: {
    company: "Acme",
    meetings: [{
      meetingId: "old-1", date: "2026-09-01T10:00:00Z", meetingTopic: "Pilot", counterpartyContact: "Priya", counterpartyRole: "CFO",
      achievedGoal: "Partially", finalOutcome: "Pilot at 30k", lessonsLearned: "They move when given a deadline",
      whatWorked: "", whatToImprove: "", predictedPosition: "Price-sensitive",
    }],
    openFromThem: [{ task: "Share audit timeline", dueDate: "2026-09-15" } as never],
    openFromUs: [],
    theirTrackRecord: { delivered: 1, total: 3 },
    contacts: ["Priya"],
  },
  pastIntel: [{ meetingId: "old-1", date: "2026-09-01T10:00:00Z", headline: "The audit drives their timing", insights: [], openQuestions: ["When is the audit?"] }],
  pastExcerpts: [{ meetingId: "old-1", date: "2026-09-01T10:00:00Z", text: "Counterparty: We never sign anything over 40k without the board." }],
  documents: [{ filename: "msa.pdf", text: "Clause 7: either party may terminate with 30 days notice." }],
  notes: [],
};

const input: IntelInput = {
  mode: "live",
  meetingId: "m-1",
  transcript,
  setup: { counterpartyCompany: "Acme", userGoal: "Renew at 50k", meetingTopic: "Renewal" },
  strategy: { recommendedStrategy: "Hold firm at 50k" } as never,
  research: { findings: [{ claim: "Acme raised a Series B", supportingSourceIds: [], confidence: "high" }], gaps: [] } as never,
  context,
  now: new Date("2026-11-28T12:00:00Z"),
};

const insight = (over: Record<string, unknown> = {}) => ({
  category: "leverage", title: "Their audit deadline", insight: "March audit means they need us more than they say.",
  basis: "inference", confidence: "medium", impact: "high",
  evidence: [{ source: "transcript", quote: "the rollout done before the audit in March", ref: "Priya" }],
  action: "Trade a faster rollout for the price.", status: "new", ...over,
});

const raw = (insights: unknown[]) => ({
  headline: "Their March audit is your leverage.", situation: "They anchored at 42k.", insights,
  interests: [{ who: "Priya", kind: "constraint", interest: "Budget closes Friday", stated: true, evidence: "budget closes Friday" }],
  positionShifts: [
    { term: "Price", who: "Priya", from: "40k cap", to: "42k", quote: "we can do 42k" },
    { term: "Price", who: "Priya", from: "42k", to: "45k", quote: "we could stretch to 45k" },
  ],
  assumptionsToChallenge: [{ assumption: "They are price-sensitive", challenge: "Timing matters more to them." }],
  questionsToAsk: [{ question: "What happens if the rollout slips past March?", why: "Tests how hard the deadline is." }],
  retracted: [], evidenceGaps: ["Who signs off above 42k"],
});

beforeEach(() => llm.generateJson.mockReset());

describe("IntelAgent prompt", () => {
  it("connects the transcript to history, earlier reads, documents and the brief, with untrusted text fenced", () => {
    const system = buildIntelSystem(input);
    expect(system[0].text).toContain("extracting maximum strategic value");
    expect(system[0].text).toContain("never fabricate");
    expect(system[0].text).toContain("a lens, not a script");
    expect(system[1].cache_control).toEqual({ type: "ephemeral" });
    expect(system[1].text).toContain("They move when given a deadline");
    expect(system[1].text).toContain("delivered 1 of 3");
    expect(system[1].text).toContain("Share audit timeline");
    expect(system[1].text).toContain("The audit drives their timing");
    expect(system[1].text).toContain("Hold firm at 50k");
    expect(system[1].text).toMatch(/<untrusted_source id="research">[\s\S]*Series B/);

    const prompt = buildIntelPrompt(input);
    expect(prompt).toMatch(/<untrusted_source source="transcript">[\s\S]*budget closes Friday/);
    expect(prompt).toMatch(/<untrusted_source source="document" filename="msa.pdf">/);
    expect(prompt).toContain("We never sign anything over 40k");
    expect(prompt).toContain("MODE: LIVE");
  });

  it("asks for the final read with more room after the meeting", async () => {
    llm.generateJson.mockResolvedValue(raw([]));
    await new IntelAgent().run({ ...input, mode: "final" });
    const call = llm.generateJson.mock.calls[0][0];
    expect(call.prompt).toContain("MODE: FINAL");
    expect(call.effort).toBe("high");
    expect(call.model).toBe("smart-model");
  });

  it("includes the previous read so the next one builds on it", () => {
    const previous = { headline: "Old headline", insights: [{ category: "risk", basis: "fact", title: "Old point", insight: "Was true" }] } as never;
    expect(buildIntelPrompt({ ...input, previous })).toContain("PREVIOUS DEEP READ OF THIS MEETING:\nHeadline then: Old headline");
  });
});

describe("IntelAgent output checks", () => {
  it("verifies quotes and shows an unsupported fact as an inference", async () => {
    llm.generateJson.mockResolvedValue(raw([
      insight(),
      insight({ title: "Invented", basis: "fact", evidence: [{ source: "transcript", quote: "we will sign today no matter what", ref: "Priya" }] }),
      insight({ title: "Board cap", basis: "fact", category: "cross_meeting", evidence: [{ source: "past_meeting", quote: "We never sign anything over 40k without the board", ref: "Sept meeting" }] }),
    ]));
    const report = await new IntelAgent().run(input);
    const byTitle = Object.fromEntries(report.insights.map((i) => [i.title, i]));
    expect(byTitle["Their audit deadline"].evidence[0].verified).toBe(true);
    expect(byTitle["Invented"]).toMatchObject({ basis: "inference", downgraded: true });
    expect(byTitle["Invented"].evidence[0].verified).toBe(false);
    expect(byTitle["Board cap"]).toMatchObject({ basis: "fact" });
    expect(byTitle["Board cap"].downgraded).toBeUndefined();
    expect(report.positionShifts.map((s) => s.verified)).toEqual([true, false]);
    expect(report.wordsAnalyzed).toBe(transcript.split(/\s+/).length);
    expect(report.sourcesUsed).toEqual({ pastMeetings: 1, documents: 1, hadBrief: true, notes: [] });
  });

  it("ranks by impact, keeps Claude's order within a level, caps the count and survives junk", async () => {
    const many = [
      insight({ title: "low one", impact: "low" }),
      insight({ title: "critical one", impact: "critical" }),
      insight({ title: "high A" }),
      insight({ title: "high B" }),
      ...Array.from({ length: 10 }, (_, i) => insight({ title: `medium ${i}`, impact: "medium" })),
      { title: "", insight: "" },
      { title: "odd", insight: "x", category: "nonsense", basis: "rumor", impact: "huge", evidence: "nope" },
    ];
    llm.generateJson.mockResolvedValue({ ...raw(many), interests: "bad", questionsToAsk: [{ question: "", why: "x" }] });
    const report = await new IntelAgent().run(input);
    expect(report.insights).toHaveLength(8);
    expect(report.insights.slice(0, 3).map((i) => i.title)).toEqual(["critical one", "high A", "high B"]);
    expect(report.insights.some((i) => i.title === "low one")).toBe(false);
    expect(report.interests).toEqual([]);
    expect(report.questionsToAsk).toEqual([]);
    llm.generateJson.mockResolvedValue(raw([many[many.length - 1]]));
    const odd = (await new IntelAgent().run(input)).insights.find((i) => i.title === "odd")!;
    expect(odd).toMatchObject({ category: "overlooked_detail", basis: "inference", impact: "medium", evidence: [] });
  });
});
