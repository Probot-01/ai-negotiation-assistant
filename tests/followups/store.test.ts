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

  it("merges a regenerated recap: matches keep id and tick, new ones are added, only open ones are dropped", () => {
    const [quote, call, deck] = store.saveFollowUpsFromRecap("m-1", "Renewal", [
      { task: "Send the quote", owner: "Priya", side: "them" },
      { task: "Book the next call", owner: "Us", side: "us" },
      { task: "Share the deck", owner: "Us", side: "us" },
    ], at);
    store.setFollowUpStatus("m-1", quote.id, "done", at);
    store.setFollowUpStatus("m-1", deck.id, "done", at);

    const again = store.saveFollowUpsFromRecap("m-1", "Renewal", [
      { task: "  send THE quote ", owner: "Priya", side: "them", dueDate: "2026-10-20" },
      { task: "Send the quote", owner: "Us", side: "us" },
      { task: "Draft the SLA", owner: "Us", side: "us" },
    ]);
    expect(again).toHaveLength(4);
    // Same side and text: same follow-up, still done, with the new due date.
    expect(again[0]).toMatchObject({ id: quote.id, status: "done", dueDate: "2026-10-20" });
    // Same text for the other side is a different follow-up.
    expect(again[1]).toMatchObject({ side: "us", status: "open" });
    expect(again[1].id).not.toBe(quote.id);
    expect(again[2]).toMatchObject({ task: "Draft the SLA", status: "open" });
    // The done one the recap no longer lists stays; the open one is dropped.
    expect(again[3]).toMatchObject({ id: deck.id, status: "done" });
    expect(again.some(f => f.id === call.id)).toBe(false);
    expect(store.readFollowUps("m-1")).toEqual(again);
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
