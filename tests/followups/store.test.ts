import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// data/ is resolved from process.cwd() when the modules load, so point cwd at a temp dir first.
let tmpRoot: string;
let store: typeof import("@/lib/followups/store");

beforeEach(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-fu-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.resetModules();
  store = await import("@/lib/followups/store");
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const at = new Date("2026-10-10T12:00:00Z");

describe("follow-up store", () => {
  it("saves a recap's action items, skipping blanks and repeats and keeping only real dates", () => {
    const items = store.saveFollowUpsFromRecap("m-1", "Renewal with Acme", [
      { task: "Send the revised quote", owner: "Priya", side: "them", dueDate: "2026-10-14" },
      { task: "send the  revised quote", owner: "Priya", side: "them" },
      { task: "Share the SLA draft", owner: "Us", dueDate: "Friday" },
      { task: "  ", owner: "x" },
    ], at);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ meetingId: "m-1", meetingName: "Renewal with Acme", side: "them", dueDate: "2026-10-14", status: "open" });
    expect(items[1]).toMatchObject({ task: "Share the SLA draft", side: "us", dueDate: "" });
    expect(store.readFollowUps("m-1")).toEqual(items);
  });

  it("keeps the id and done tick of a task when the recap is generated again", () => {
    const [first] = store.saveFollowUpsFromRecap("m-1", "Renewal", [{ task: "Send the quote", owner: "Priya", side: "them" }], at);
    store.setFollowUpStatus("m-1", first.id, "done", at);
    const again = store.saveFollowUpsFromRecap("m-1", "Renewal", [
      { task: "Send the quote", owner: "Priya", side: "them" },
      { task: "Book the next call", owner: "Us", side: "us" },
    ]);
    expect(again[0]).toMatchObject({ id: first.id, status: "done", doneAt: at.toISOString() });
    expect(again[1].status).toBe("open");
  });

  it("ticks off and reopens, and returns null for an unknown id", () => {
    const [item] = store.saveFollowUpsFromRecap("m-1", "Renewal", [{ task: "Send the quote", owner: "Priya", side: "them" }], at);
    expect(store.setFollowUpStatus("m-1", item.id, "done", at)).toMatchObject({ status: "done", doneAt: at.toISOString() });
    const reopened = store.setFollowUpStatus("m-1", item.id, "open");
    expect(reopened?.status).toBe("open");
    expect(reopened?.doneAt).toBeUndefined();
    expect(store.setFollowUpStatus("m-1", "nope", "done")).toBeNull();
  });

  it("lists every meeting's follow-ups: open by due date, undated after, done last", () => {
    store.saveFollowUpsFromRecap("m-1", "A", [
      { task: "Undated task", owner: "x", side: "us" },
      { task: "Late task", owner: "x", side: "them", dueDate: "2026-10-20" },
    ], at);
    const [done] = store.saveFollowUpsFromRecap("m-2", "B", [
      { task: "Finished task", owner: "x", side: "us", dueDate: "2026-10-01" },
      { task: "Early task", owner: "x", side: "us", dueDate: "2026-10-12" },
    ], at);
    store.setFollowUpStatus("m-2", done.id, "done");
    expect(store.listAllFollowUps().map(f => f.task)).toEqual(["Early task", "Late task", "Undated task", "Finished task"]);
  });

  it("rejects a meeting id that could escape data/", () => {
    expect(() => store.readFollowUps("../etc")).toThrow();
  });
});
