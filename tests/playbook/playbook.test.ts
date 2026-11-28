import { beforeEach, describe, expect, it, vi } from "vitest";

const llm = vi.hoisted(() => ({ generateJson: vi.fn() }));
vi.mock("@/lib/llm", () => ({ FAST_MODEL: "fast-model", SMART_MODEL: "smart-model", generateJson: llm.generateJson }));
vi.mock("@/lib/db/knowledgeGraph", () => ({ queryGraph: () => [] }));
vi.mock("@/lib/rag/retrieve", () => ({ retrieveContext: async () => [] }));

import {
  BOOKS, DEBRIEF_PLAYBOOK, LIVE_PLAYBOOK, NEGOTIATION_PLAYBOOK, PREP_PLAYBOOK, TECHNIQUES, TECHNIQUE_IDS,
  describeTechnique, isTechniqueId,
} from "@/lib/prompts/playbook";
import { STRATEGY_SYSTEM_PROMPT } from "@/lib/prompts/strategyAgent";
import { buildCachedSystemPrompt, LIVE_COACH_ROLE } from "@/lib/agents/cachedContext";
import { StrategyAgent, normaliseBrief, normalisePlan } from "@/lib/agents/strategyAgent";
import { MonitorAgent } from "@/lib/agents/monitorAgent";
import { ConversationState } from "@/lib/agents/conversationState";
import { RecapAgent, normalizeSkillReview } from "@/lib/agents/RecapAgent";
import { parseRehearsalRequest } from "@/lib/rehearsal/validate";
import { REHEARSAL_FEEDBACK_SYSTEM, buildFeedbackPrompt } from "@/lib/prompts/rehearsal";
import { DEMO_RESEARCH, DEMO_SETUP, DEMO_STRATEGY } from "@/lib/demo/sampleMeeting";
import { StrategyBriefSchema, type NegotiationPlan, type StrategyBrief } from "@/types/strategy";
import { LiveInsightSchema } from "@/types/insight";

const plan = DEMO_STRATEGY.plan as NegotiationPlan;

beforeEach(() => {
  llm.generateJson.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("the playbook", () => {
  it("covers each book's core ideas", () => {
    for (const idea of ["BATNA", "ZOPA", "Interests, not positions", "Objective criteria"]) expect(PREP_PLAYBOOK).toContain(idea);
    for (const idea of ["accusation audit", "calibrated", "No"]) expect(PREP_PLAYBOOK).toContain(idea);
    for (const idea of ["situational matrix", "Leverage", "shrinking steps"]) expect(PREP_PLAYBOOK).toContain(idea);
    for (const idea of ["contingent", "multiple equivalent simultaneous offers", "fixed pie"]) expect(PREP_PLAYBOOK).toContain(idea);
    for (const idea of ["reciprocity", "social proof", "authority", "liking", "scarcity", "unity"]) expect(PREP_PLAYBOOK).toContain(idea);
    for (const idea of ["golden_bridge", "go_to_the_balcony", "label", "mirror"]) expect(LIVE_PLAYBOOK).toContain(idea);
    expect(DEBRIEF_PLAYBOOK).toContain("Getting Past No");
    expect(NEGOTIATION_PLAYBOOK).toContain(PREP_PLAYBOOK);
    expect(NEGOTIATION_PLAYBOOK).toContain(LIVE_PLAYBOOK);
    expect(NEGOTIATION_PLAYBOOK).toContain(DEBRIEF_PLAYBOOK);
  });

  it("forbids dishonest tactics in every part", () => {
    for (const part of [PREP_PLAYBOOK, LIVE_PLAYBOOK, DEBRIEF_PLAYBOOK]) expect(part).toMatch(/Never suggest lying/);
  });

  it("names every technique the live coach can tag, each tied to one of the six books", () => {
    for (const id of TECHNIQUE_IDS) {
      expect(BOOKS[TECHNIQUES[id].book]).toBeDefined();
      // The live coach can only tag a move the playbook tells it about.
      expect(LIVE_PLAYBOOK).toMatch(new RegExp(`[(, ]${id}[),]`));
    }
    expect(new Set(Object.values(TECHNIQUES).map((t) => t.book)).size).toBe(6);
    expect(isTechniqueId("label")).toBe(true);
    expect(isTechniqueId("toString")).toBe(false);
    expect(describeTechnique("golden_bridge")).toBe("Build a golden bridge (Getting Past No)");
    expect(describeTechnique("nope")).toBeUndefined();
  });
});

describe("brief", () => {
  it("the strategy prompt includes the preparation playbook and asks for calibrated questions", () => {
    expect(STRATEGY_SYSTEM_PROMPT).toContain(PREP_PLAYBOOK);
    expect(STRATEGY_SYSTEM_PROMPT).toMatch(/start[s]? with "How" or "What"/);
  });

  it("the demo brief, plan included, passes the brief schema", () => {
    const parsed = StrategyBriefSchema.safeParse(DEMO_STRATEGY);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.plan?.dealType).toBe("balanced");
  });

  it("an old brief without a plan is still valid", () => {
    const { plan: _plan, ...old } = DEMO_STRATEGY;
    expect(StrategyBriefSchema.safeParse(old).success).toBe(true);
  });

  it("normalisePlan cleans blanks and caps lists, and rejects a plan it can't repair", () => {
    const messy = {
      ...plan,
      styleAdvice: "  Problem-solve.  ",
      packages: ["A", " ", "B", "C", "D", "E"],
      tradeOffs: [{ give: "term", get: "price", why: "" }, { give: "", get: "x", why: "y" }, "junk"],
      persuasion: [{ principle: "scarcity", move: "Real deadline" }, { principle: "bribery", move: "no" }],
    };
    const out = normalisePlan(messy)!;
    expect(out.styleAdvice).toBe("Problem-solve.");
    expect(out.packages).toEqual(["A", "B", "C", "D"]);
    expect(out.tradeOffs).toEqual([{ give: "term", get: "price", why: "" }]);
    expect(out.persuasion).toEqual([{ principle: "scarcity", move: "Real deadline" }]);
    expect(normalisePlan({ ...plan, dealType: "war" })).toBeUndefined();
    expect(normalisePlan({ ...plan, ourBatna: "" })).toBeUndefined();
    expect(normalisePlan(null)).toBeUndefined();
  });

  it("StrategyAgent asks for the plan and keeps it", async () => {
    llm.generateJson.mockResolvedValue(DEMO_STRATEGY);
    const brief = await new StrategyAgent().run(DEMO_SETUP, DEMO_RESEARCH);
    expect(brief.plan).toEqual(plan);
    const call = llm.generateJson.mock.calls[0][0];
    expect(call.schema.required).toContain("plan");
    expect(call.schema.properties.plan.additionalProperties).toBe(false);
  });

  it("a broken plan is dropped without costing a retry or the rest of the brief", async () => {
    llm.generateJson.mockResolvedValue({ ...DEMO_STRATEGY, plan: { dealType: "war" } });
    const brief = await new StrategyAgent().run(DEMO_SETUP, DEMO_RESEARCH);
    expect(llm.generateJson).toHaveBeenCalledTimes(1);
    expect(brief.plan).toBeUndefined();
    expect(brief.recommendedStrategy).toBe(DEMO_STRATEGY.recommendedStrategy);
    expect(normaliseBrief({ ...DEMO_STRATEGY }).plan).toEqual(plan);
  });
});

describe("live coaching", () => {
  it("puts the live playbook in the system prompt, before the cached meeting context", () => {
    const system = buildCachedSystemPrompt(DEMO_STRATEGY, DEMO_RESEARCH, DEMO_SETUP);
    expect(system[0].text).toBe(LIVE_COACH_ROLE);
    expect(system[0].text).toContain(LIVE_PLAYBOOK);
    expect(system[1].cache_control).toEqual({ type: "ephemeral" });
    expect(system[1].text).toContain("accusationAudit");
    // Byte-identical across calls, so the prompt cache keeps hitting.
    expect(JSON.stringify(buildCachedSystemPrompt(DEMO_STRATEGY, DEMO_RESEARCH, DEMO_SETUP))).toBe(JSON.stringify(system));
  });

  it("asks for a technique on each tip, keeps known ones and drops made-up ones", async () => {
    const state = new ConversationState();
    state.addTranscriptSegment("them", "That's our final offer, take it or leave it.");
    llm.generateJson.mockResolvedValue({
      insights: [
        { type: "warning", text: "Ultimatum. Ask: \"What would need to be true for this to work for you?\"", tier: "interrupt", relatedEntityIds: [], speaker: "them", sourceQuote: "take it or leave it", technique: "golden_bridge" },
        { type: "question", text: "Mirror them: \"Your final offer?\" and then wait.", tier: "pause", relatedEntityIds: [], speaker: "them", sourceQuote: "", technique: "jedi_mind_trick" },
        { type: "flag", text: "Note the hard line for the debrief.", tier: "query", relatedEntityIds: [], speaker: "them", sourceQuote: "", technique: "none" },
      ],
      dealSheet: [], concessions: [], people: [],
      walkAway: { level: "unknown", term: "", theirOffer: "", ourLimit: "", explanation: "" },
    });
    const result = await new MonitorAgent().analyze(state, "m-1", [{ type: "text", text: "sys" }], {
      walkAwayCondition: "", dealSheet: [], walkAway: null, concessions: [], recentInsights: [],
    });
    const call = llm.generateJson.mock.calls[0][0];
    const item = call.schema.properties.insights.items;
    expect(item.required).toContain("technique");
    expect(item.properties.technique.enum).toEqual([...TECHNIQUE_IDS, "none"]);
    expect(call.prompt).toMatch(/set technique to that move's id/);
    expect(result.insights.map((i) => i.technique)).toEqual(["golden_bridge", undefined, undefined]);
    for (const insight of result.insights) expect(LiveInsightSchema.safeParse(insight).success).toBe(true);
  });
});

describe("recap and rehearsal feedback", () => {
  const recap = {
    outcome: "o", commitmentsUs: [], commitmentsThem: [], actionItems: [], keyMoments: [], whatWorked: "", whatToImprove: "",
    nextSteps: [], followUpEmail: "", coaching: [],
    skillReview: [
      { technique: "label", verdict: "missed", moment: "They sounded frustrated about delays and we moved on.", betterLine: "\"It sounds like the delays hurt.\"" },
      { technique: "made_up", verdict: "missed", moment: "x", betterLine: "y" },
      { technique: "anchor", verdict: "great", moment: "x", betterLine: "y" },
      { technique: "mirror", verdict: "used_well", moment: "", betterLine: "y" },
    ],
  };

  it("the recap asks for a skill review with the debrief playbook and keeps only valid entries", async () => {
    llm.generateJson.mockResolvedValue(recap);
    const out = await new RecapAgent().run(DEMO_SETUP, "Me: hi\nCounterparty: hello", DEMO_STRATEGY as StrategyBrief, []);
    const call = llm.generateJson.mock.calls[0][0];
    expect(call.system).toContain(DEBRIEF_PLAYBOOK);
    expect(call.schema.required).toContain("skillReview");
    expect(out.skillReview).toEqual([recap.skillReview[0]]);
  });

  it("normalizeSkillReview caps at six and survives junk", () => {
    expect(normalizeSkillReview("nope")).toEqual([]);
    expect(normalizeSkillReview(Array(9).fill(recap.skillReview[0]))).toHaveLength(6);
  });

  it("rehearsal feedback uses the debrief playbook and checks the run against the prepared plan", () => {
    expect(REHEARSAL_FEEDBACK_SYSTEM).toContain(DEBRIEF_PLAYBOOK);
    const r = parseRehearsalRequest({ setup: DEMO_SETUP, strategy: DEMO_STRATEGY, difficulty: "tough", messages: [] });
    if (typeof r === "string") throw new Error(r);
    expect(r.strategy?.plan).toEqual(plan);
    const prompt = buildFeedbackPrompt(DEMO_SETUP, r.strategy, [], "tough");
    expect(prompt).toContain("PREPARED PLAN");
    expect(prompt).toContain(plan.accusationAudit[0]);
  });

  it("a malformed plan in a rehearsal request is dropped, not rejected", () => {
    const r = parseRehearsalRequest({ setup: DEMO_SETUP, strategy: { ...DEMO_STRATEGY, plan: { dealType: 3 } }, difficulty: "tough", messages: [] });
    if (typeof r === "string") throw new Error(r);
    expect(r.strategy?.plan).toBeUndefined();
    expect(buildFeedbackPrompt(DEMO_SETUP, r.strategy, [], "tough")).not.toContain("PREPARED PLAN");
  });
});
