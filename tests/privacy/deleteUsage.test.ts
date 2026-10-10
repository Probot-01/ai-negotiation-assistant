import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const chroma = vi.hoisted(() => ({ deleteMeetingCollection: vi.fn(), meetingCollectionExists: vi.fn() }));
vi.mock("@/lib/db/vectorStore", () => ({
  deleteMeetingCollection: chroma.deleteMeetingCollection,
  meetingCollectionExists: chroma.meetingCollectionExists,
}));

let tmpRoot: string;
let usageDir: string;

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-"));
  usageDir = path.join(tmpRoot, "usage");
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.stubEnv("USAGE_DATA_DIR", usageDir);
  chroma.deleteMeetingCollection.mockReset().mockResolvedValue("deleted");
  chroma.meetingCollectionExists.mockReset().mockResolvedValue(false);
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("deleteMeetingData and usage totals", () => {
  it("clears the meeting's in-memory totals and its saved usage file", async () => {
    const usage = await import("@/lib/observability/usage");
    const { deleteMeetingData } = await import("@/lib/privacy/deleteMeetingData");

    usage.withMeeting("m1", () =>
      usage.recordUsage({ label: "Recap", model: "claude-sonnet-5-5", usage: { input_tokens: 1000, output_tokens: 200 }, durationMs: 5 })
    );
    const file = path.join(usageDir, "m1.json");
    expect(usage.getMeetingUsage("m1").calls).toBe(1);
    expect(fs.existsSync(file)).toBe(true);

    await deleteMeetingData("m1", { retryDelayMs: 0 });

    expect(usage.getMeetingUsage("m1").calls).toBe(0);
    expect(fs.existsSync(file)).toBe(false);
  });
});
