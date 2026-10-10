import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const chroma = vi.hoisted(() => ({
  deleteMeetingCollection: vi.fn(),
  meetingCollectionExists: vi.fn(),
  listMeetingCollectionIds: vi.fn(),
}));
vi.mock("@/lib/db/vectorStore", () => chroma);

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-10-10T12:00:00Z");

let tmpRoot: string;
let retention: typeof import("@/lib/privacy/retention");

beforeEach(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-ret-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  chroma.deleteMeetingCollection.mockReset().mockResolvedValue("deleted");
  chroma.meetingCollectionExists.mockReset().mockResolvedValue(false);
  chroma.listMeetingCollectionIds.mockReset().mockResolvedValue([]);
  vi.resetModules();
  retention = await import("@/lib/privacy/retention");
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function writeFile(subdir: string, id: string, ageDays: number) {
  const dir = path.join(tmpRoot, "data", subdir);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.json`);
  fs.writeFileSync(file, "{}");
  const t = new Date(NOW.getTime() - ageDays * DAY);
  fs.utimesSync(file, t, t);
  return file;
}

describe("getRetentionDays", () => {
  it.each([
    [undefined, 90],
    ["", 90],
    ["30", 30],
    ["0.5", 0.5],
    ["0", null],
    ["off", null],
    ["never", null],
    ["-5", 90],
    ["abc", 90],
  ])("MEETING_RETENTION_DAYS=%j gives %j", (value, expected) => {
    if (value === undefined) vi.stubEnv("MEETING_RETENTION_DAYS", undefined as unknown as string);
    else vi.stubEnv("MEETING_RETENTION_DAYS", value);
    expect(retention.getRetentionDays()).toBe(expected);
  });
});

describe("sweepExpiredMeetings", () => {
  it("deletes meetings idle past the limit and keeps recent ones", async () => {
    vi.stubEnv("MEETING_RETENTION_DAYS", "30");
    const old = writeFile("outcomes", "old-meeting", 45);
    const fresh = writeFile("graphs", "fresh-meeting", 5);

    const result = await retention.sweepExpiredMeetings(NOW);

    expect(result.deleted).toEqual(["old-meeting"]);
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(fresh)).toBe(true);
    expect(chroma.deleteMeetingCollection).toHaveBeenCalledWith("old-meeting");
  });

  it("uses the newest file across folders as the meeting's last activity", async () => {
    vi.stubEnv("MEETING_RETENTION_DAYS", "30");
    writeFile("graphs", "mixed", 100);
    writeFile("activity", "mixed", 2);
    expect((await retention.sweepExpiredMeetings(NOW)).deleted).toEqual([]);
  });

  it("starts the clock for meetings that exist only in Chroma", async () => {
    vi.stubEnv("MEETING_RETENTION_DAYS", "30");
    chroma.listMeetingCollectionIds.mockResolvedValue(["chroma-only", "not a valid id!"]);

    expect((await retention.sweepExpiredMeetings(NOW)).deleted).toEqual([]);
    const activity = path.join(tmpRoot, "data", "activity", "chroma-only.json");
    expect(fs.existsSync(activity)).toBe(true);

    // 31 days later with no activity, it goes.
    const t = new Date(NOW.getTime() - 31 * DAY);
    fs.utimesSync(activity, t, t);
    expect((await retention.sweepExpiredMeetings(NOW)).deleted).toEqual(["chroma-only"]);
  });

  it("does nothing when retention is off", async () => {
    vi.stubEnv("MEETING_RETENTION_DAYS", "0");
    writeFile("outcomes", "ancient", 1000);
    const result = await retention.sweepExpiredMeetings(NOW);
    expect(result).toEqual({ retentionDays: null, deleted: [], failed: [] });
    expect(chroma.listMeetingCollectionIds).not.toHaveBeenCalled();
  });

  it("reports failed deletes and keeps their files for the next sweep", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    vi.stubEnv("MEETING_RETENTION_DAYS", "30");
    const file = writeFile("outcomes", "stuck", 60);
    chroma.deleteMeetingCollection.mockRejectedValue(new Error("fetch failed"));

    const pending = retention.sweepExpiredMeetings(NOW);
    await vi.runAllTimersAsync();
    const result = await pending;
    vi.useRealTimers();

    expect(result.deleted).toEqual([]);
    expect(result.failed).toEqual([{ meetingId: "stuck", error: expect.stringContaining("fetch failed") }]);
    expect(fs.existsSync(file)).toBe(true);
  });

  it("still sweeps files when Chroma can't be listed", async () => {
    vi.stubEnv("MEETING_RETENTION_DAYS", "30");
    chroma.listMeetingCollectionIds.mockRejectedValue(new Error("fetch failed"));
    writeFile("consent", "old", 40);
    const result = await retention.sweepExpiredMeetings(NOW);
    expect(result.searchIndexError).toBe("fetch failed");
    expect(result.deleted).toEqual(["old"]);
  });
});
