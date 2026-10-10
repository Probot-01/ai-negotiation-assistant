import fs from "fs";
import path from "path";
import type { MeetingSetup } from "@/types/meeting";
import type { StrategyBrief } from "@/types/strategy";
import type { MeetingRecap } from "@/types/recap";
import { meetingDataPath } from "@/lib/security/meetingId";

/**
 * This is the foundation of the long-term competitive moat. Every other part of this system 
 * can be replicated by a competitor with enough engineering. This outcome dataset cannot — 
 * it only exists because real users had real negotiations and told us what happened. 
 * Treat this data with care: anonymize before any external use, never use without explicit user consent.
 */

export interface OutcomeRecord {
  meetingId: string;
  achievedGoal: string;
  finalOutcome: string;
  lessonsLearned: string;
  setup: MeetingSetup;
  strategy: StrategyBrief;
  recap: MeetingRecap;
  /** The user ticked the opt-in to let this outcome improve future recommendations. */
  allowTraining: boolean;
  timestamp: string;
}

const OUTCOMES_DIR = path.join(process.cwd(), "data", "outcomes");

export function saveOutcome(
  meetingId: string,
  outcome: {
    achievedGoal: string;
    finalOutcome: string;
    lessonsLearned: string;
    setup: MeetingSetup;
    strategy: StrategyBrief;
    recap: MeetingRecap;
    allowTraining: boolean;
  }
): void {
  if (!fs.existsSync(OUTCOMES_DIR)) {
    fs.mkdirSync(OUTCOMES_DIR, { recursive: true });
  }

  const record: OutcomeRecord = {
    meetingId,
    ...outcome,
    timestamp: new Date().toISOString(),
  };

  const filePath = meetingDataPath("outcomes", meetingId);
  fs.writeFileSync(filePath, JSON.stringify(record, null, 2), "utf8");
}

export function getAllOutcomes(): OutcomeRecord[] {
  if (!fs.existsSync(OUTCOMES_DIR)) {
    return [];
  }

  const files = fs.readdirSync(OUTCOMES_DIR);
  const outcomes: OutcomeRecord[] = [];

  for (const file of files) {
    if (file.endsWith(".json")) {
      const filePath = path.join(OUTCOMES_DIR, file);
      try {
        const content = fs.readFileSync(filePath, "utf8");
        outcomes.push(JSON.parse(content));
      } catch (err) {
        console.error(`Failed to read outcome file: ${filePath}`, err);
      }
    }
  }

  return outcomes;
}

export function exportTrainingDataset(): {
  input: string;
  output: string;
  label: "success" | "partial" | "failure";
}[] {
  // Only outcomes the user explicitly opted in. Records saved before the opt-in existed have no flag and are excluded.
  const outcomes = getAllOutcomes().filter((record) => record.allowTraining === true);
  
  return outcomes.map((record) => {
    const input = `
SETUP:
${JSON.stringify(record.setup, null, 2)}
STRATEGY BRIEF:
${JSON.stringify(record.strategy, null, 2)}
    `.trim();

    const output = `
RECAP OUTCOME:
${record.recap.outcome}
WHAT WORKED:
${record.recap.whatWorked}
WHAT TO IMPROVE:
${record.recap.whatToImprove}
    `.trim();

    let label: "success" | "partial" | "failure";
    if (record.achievedGoal === "Yes") {
      label = "success";
    } else if (record.achievedGoal === "Partially") {
      label = "partial";
    } else {
      label = "failure";
    }

    return { input, output, label };
  });
}
