import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeetingRecap } from "@/types/recap";
import type { MeetingSetup } from "@/types/meeting";
import type { StrategyBrief } from "@/types/strategy";

let tmpRoot: string;
let store: typeof import("@/lib/db/outcomeStore");

beforeEach(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-outcomes-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.resetModules();
  store = await import("@/lib/db/outcomeStore");
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function save(meetingId: string, allowTraining: boolean) {
  store.saveOutcome(meetingId, {
    achievedGoal: "Yes",
    finalOutcome: "",
    lessonsLearned: "",
    setup: {} as MeetingSetup,
    strategy: {} as StrategyBrief,
    recap: { outcome: "deal", whatWorked: "", whatToImprove: "" } as unknown as MeetingRecap,
    allowTraining,
  });
}

describe("exportTrainingDataset", () => {
  it("includes only outcomes the user opted in", () => {
    save("opted-in", true);
    save("opted-out", false);
    // A record written before the opt-in existed has no flag.
    fs.writeFileSync(
      path.join(tmpRoot, "data", "outcomes", "legacy.json"),
      JSON.stringify({ meetingId: "legacy", achievedGoal: "Yes", recap: { outcome: "x" } })
    );

    expect(store.getAllOutcomes()).toHaveLength(3);
    const dataset = store.exportTrainingDataset();
    expect(dataset).toHaveLength(1);
    expect(dataset[0].label).toBe("success");
  });
});
