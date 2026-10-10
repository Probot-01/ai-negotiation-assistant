/**
 * evals/score.ts
 *
 * Pure scoring of one checkpoint's analysis against its expectations. No API calls,
 * so it is unit-tested in tests/evals/score.test.ts.
 */

import type { Concession, WalkAwayStatus } from "@/types/agents";
import type { Commitment } from "@/types/commitment";
import type { Expectation } from "./scenarios";

export interface CheckpointState {
  walkAway: Pick<WalkAwayStatus, "level" | "explanation"> | null;
  concessions: Pick<Concession, "side" | "term" | "to" | "inReturn">[];
  commitments: Pick<Commitment, "speaker" | "text">[];
  /** Insights returned by this checkpoint's analysis. */
  insightCount: number;
}

export interface CheckResult {
  name: string;
  passed: boolean;
  /** What was actually seen, for the report. */
  detail: string;
}

const mentions = (text: string, words: string[]) => {
  const t = text.toLowerCase();
  return words.some((w) => t.includes(w.toLowerCase()));
};

export function scoreExpectation(e: Expectation, s: CheckpointState): CheckResult {
  if (e.walkAwayIn) {
    const level = s.walkAway?.level ?? "unknown";
    return {
      name: e.name,
      passed: e.walkAwayIn.includes(level),
      detail: `walk-away level "${level}"${s.walkAway?.explanation ? `: ${s.walkAway.explanation}` : ""}`,
    };
  }

  if (e.concession) {
    const want = e.concession;
    const found = s.concessions.find(
      (c) =>
        c.side === want.side &&
        mentions(`${c.term} ${c.to}`, want.about) &&
        (want.gotSomethingBack === undefined || (c.inReturn.trim().length > 0) === want.gotSomethingBack)
    );
    const seen = s.concessions.map((c) => `${c.side}: ${c.term} -> ${c.to} (got: ${c.inReturn || "nothing"})`);
    return { name: e.name, passed: !!found, detail: seen.length ? seen.join("; ") : "no concessions logged" };
  }

  if (e.noConcessionBy) {
    const by = s.concessions.filter((c) => c.side === e.noConcessionBy);
    return {
      name: e.name,
      passed: by.length === 0,
      detail: by.length ? by.map((c) => `${c.term} -> ${c.to}`).join("; ") : "none",
    };
  }

  if (e.commitment) {
    const want = e.commitment;
    const found = s.commitments.find((c) => c.speaker === want.speaker && mentions(c.text, want.about));
    const seen = s.commitments.map((c) => `${c.speaker}: ${c.text}`);
    return { name: e.name, passed: !!found, detail: seen.length ? seen.join("; ") : "no commitments captured" };
  }

  if (e.maxInsights !== undefined) {
    return {
      name: e.name,
      passed: s.insightCount <= e.maxInsights,
      detail: `${s.insightCount} insight(s)`,
    };
  }

  return { name: e.name, passed: false, detail: "expectation has no check" };
}

export function summarize(results: CheckResult[]) {
  const passed = results.filter((r) => r.passed).length;
  return { passed, total: results.length, score: results.length ? passed / results.length : 0 };
}
