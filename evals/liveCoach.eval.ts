/**
 * evals/liveCoach.eval.ts
 *
 * Runs the live analysis prompt (MonitorAgent) against the scripted negotiations in
 * scenarios.ts with the REAL Claude API, scores the results, and writes a report to
 * evals/results/. This costs money (a few cents per run), so it is not part of `npm test`.
 *
 *   npm run eval                    # one pass over every scenario
 *   EVAL_RUNS=3 npm run eval        # repeat to measure consistency
 *   EVAL_ONLY=commitments npm run eval
 *   EVAL_MIN_SCORE=0.9 npm run eval # fail below this overall score (default 0.8)
 *
 * Needs ANTHROPIC_API_KEY in the environment or in .env.local.
 * Research retrieval and the knowledge graph are stubbed out so no ChromaDB is needed;
 * the eval measures the prompt, not the retrieval.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/rag/retrieve", () => ({ retrieveContext: async () => [] }));
vi.mock("@/lib/db/knowledgeGraph", () => ({ queryGraph: () => [] }));

import { MonitorAgent } from "@/lib/agents/monitorAgent";
import { ConversationState } from "@/lib/agents/conversationState";
import { buildCachedSystemPrompt } from "@/lib/agents/cachedContext";
import { getMeetingUsage, withMeeting } from "@/lib/observability/usage";
import type { Concession, DealTerm, WalkAwayStatus } from "@/types/agents";
import type { ResearchSummary } from "@/types/research";
import type { StrategyBrief } from "@/types/strategy";
import { SCENARIOS, type Scenario } from "./scenarios";
import { scoreExpectation, summarize, type CheckResult } from "./score";

// ── Environment ────────────────────────────────────────────────────────────

const envFile = path.resolve(process.cwd(), ".env.local");
if (!process.env.ANTHROPIC_API_KEY && fs.existsSync(envFile)) {
  process.loadEnvFile(envFile);
}
// Keep eval spending out of the app's data/usage folder.
process.env.USAGE_DATA_DIR ??= fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-eval-usage-"));
process.env.LOG_LEVEL ??= "warn";

const RUNS = Math.max(1, Number(process.env.EVAL_RUNS ?? 1));
const MIN_SCORE = Number(process.env.EVAL_MIN_SCORE ?? 0.8);
const ONLY = process.env.EVAL_ONLY?.split(",").map((s) => s.trim()).filter(Boolean);
const scenarios = ONLY?.length ? SCENARIOS.filter((s) => ONLY.includes(s.id)) : SCENARIOS;

// ── One scenario ───────────────────────────────────────────────────────────

const EMPTY_RESEARCH: ResearchSummary = { sources: [], findings: [], entitiesFound: [], gaps: [] };

/** A plan with no research behind it: enough context for the coach without biasing the checks. */
function minimalStrategy(s: Scenario): StrategyBrief {
  return {
    situationAnalysis: `Practice scenario: ${s.title}. ${s.setup.userName} wants: ${s.setup.userGoal}`,
    theirLikelyPosition: "Unknown; no research was run for this scenario.",
    theirConstraints: [],
    ourLeveragePoints: [],
    recommendedStrategy: `Pursue the goal and protect the walk-away point: ${s.setup.walkAwayCondition}`,
    suggestedQuestions: ["", "", "", "", ""],
    redFlags: [],
    batnaReminder: `Walk away if: ${s.setup.walkAwayCondition}`,
  };
}

interface ScenarioRun {
  scenario: string;
  run: number;
  checks: (CheckResult & { afterTurn: number })[];
  costUsd: number;
  error?: string;
}

async function runScenario(s: Scenario, run: number): Promise<ScenarioRun> {
  const meetingId = `eval-${s.id}-${run}-${Date.now()}`;
  const system = buildCachedSystemPrompt(minimalStrategy(s), EMPTY_RESEARCH, s.setup);
  const conversation = new ConversationState();
  const monitor = new MonitorAgent();

  let dealSheet: DealTerm[] = [];
  let walkAway: WalkAwayStatus | null = null;
  let concessions: Concession[] = [];
  let recentInsights: string[] = [];
  let fed = 0;
  const checks: ScenarioRun["checks"] = [];

  try {
    await withMeeting(meetingId, async () => {
      for (const cp of s.checkpoints) {
        for (; fed < cp.afterTurn; fed++) {
          conversation.addTranscriptSegment(s.turns[fed].speaker, s.turns[fed].text);
        }
        const result = await monitor.analyze(conversation, meetingId, system, {
          walkAwayCondition: s.setup.walkAwayCondition,
          dealSheet,
          walkAway,
          concessions,
          recentInsights,
        });
        const at = new Date().toISOString();
        dealSheet = result.dealSheet.map((t) => ({ ...t, updatedAt: at }));
        walkAway = result.walkAway ? { ...result.walkAway, updatedAt: at } : walkAway;
        concessions = [...concessions, ...result.newConcessions];
        recentInsights = [...recentInsights, ...result.insights.map((i) => i.text)];

        for (const e of cp.expect) {
          const r = scoreExpectation(e, {
            walkAway,
            concessions,
            commitments: conversation.commitments,
            insightCount: result.insights.length,
          });
          checks.push({ ...r, afterTurn: cp.afterTurn });
        }
      }
    });
  } catch (error) {
    // A failed call fails every check that didn't run, so errors lower the score visibly.
    const ran = checks.length;
    const all = s.checkpoints.flatMap((cp) => cp.expect.map((e) => ({ e, afterTurn: cp.afterTurn })));
    for (const { e, afterTurn } of all.slice(ran)) {
      checks.push({ name: e.name, passed: false, detail: "not run (API error)", afterTurn });
    }
    return { scenario: s.id, run, checks, costUsd: getMeetingUsage(meetingId).costUsd, error: String(error) };
  }

  return { scenario: s.id, run, checks, costUsd: getMeetingUsage(meetingId).costUsd };
}

// ── Report ─────────────────────────────────────────────────────────────────

function printReport(runs: ScenarioRun[]) {
  const lines: string[] = ["", "LIVE COACH EVAL", "==============="];
  for (const r of runs) {
    const { passed, total } = summarize(r.checks);
    lines.push(`\n${r.scenario} (run ${r.run})  ${passed}/${total}  $${r.costUsd.toFixed(4)}${r.error ? `  ERROR: ${r.error}` : ""}`);
    for (const c of r.checks) {
      lines.push(`  ${c.passed ? "PASS" : "FAIL"}  [turn ${c.afterTurn}] ${c.name}`);
      if (!c.passed) lines.push(`        saw: ${c.detail}`);
    }
  }
  const overall = summarize(runs.flatMap((r) => r.checks));
  const cost = runs.reduce((sum, r) => sum + r.costUsd, 0);
  lines.push(`\nOVERALL ${overall.passed}/${overall.total} = ${(overall.score * 100).toFixed(0)}%  (min ${(MIN_SCORE * 100).toFixed(0)}%)  cost $${cost.toFixed(4)}\n`);
  console.log(lines.join("\n"));
  return { overall, cost };
}

function saveReport(runs: ScenarioRun[], overall: ReturnType<typeof summarize>, cost: number) {
  const dir = path.resolve(process.cwd(), "evals", "results");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `live-coach-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), runsPerScenario: RUNS, overall, costUsd: cost, runs }, null, 2));
  console.log(`Report saved to ${path.relative(process.cwd(), file)}`);
}

describe("live coach eval", () => {
  it.skipIf(!process.env.ANTHROPIC_API_KEY)(
    `scores at least ${MIN_SCORE * 100}% on ${scenarios.length} scripted negotiation(s)`,
    async () => {
      const runs: ScenarioRun[] = [];
      for (let run = 1; run <= RUNS; run++) {
        for (const s of scenarios) runs.push(await runScenario(s, run));
      }
      const { overall, cost } = printReport(runs);
      saveReport(runs, overall, cost);
      expect(overall.score).toBeGreaterThanOrEqual(MIN_SCORE);
    }
  );

  it.runIf(!process.env.ANTHROPIC_API_KEY)("needs ANTHROPIC_API_KEY (in the environment or .env.local)", () => {
    console.warn("Skipping the live coach eval: ANTHROPIC_API_KEY is not set.");
  });
});
