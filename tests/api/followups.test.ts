import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const llm = vi.hoisted(() => ({ generateText: vi.fn() }));
vi.mock("@/lib/llm", () => ({
  FAST_MODEL: "fast-model",
  generateText: llm.generateText,
  isRateLimitError: () => false,
}));

let tmpRoot: string;
let store: typeof import("@/lib/followups/store");
let routes: { list: typeof import("@/app/api/followups/route"); nudge: typeof import("@/app/api/followups/nudge/route") };

beforeEach(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-fu-api-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.spyOn(console, "error").mockImplementation(() => {});
  llm.generateText.mockReset().mockResolvedValue("Subject: Quick follow-up\\n\\nHi Priya, ...");
  vi.resetModules();
  store = await import("@/lib/followups/store");
  routes = { list: await import("@/app/api/followups/route"), nudge: await import("@/app/api/followups/nudge/route") };
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const req = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) });

const seed = () =>
  store.saveFollowUpsFromRecap("m-1", "Renewal with Acme", [
    { task: "Send the revised quote", owner: "Priya", side: "them", dueDate: "2026-10-08" },
    { task: "Share the SLA draft", owner: "Us", side: "us" },
  ]);

describe("/api/followups", () => {
  it("lists follow-ups and ticks one off", async () => {
    const [quote] = seed();
    const list = await (await routes.list.GET()).json();
    expect(list.followUps).toHaveLength(2);

    const res = await routes.list.PATCH(req("/api/followups", "PATCH", { meetingId: "m-1", id: quote.id, status: "done" }));
    expect(res.status).toBe(200);
    expect(store.readFollowUps("m-1")[0].status).toBe("done");
  });

  it("rejects a bad meeting id or status, and 404s an unknown follow-up", async () => {
    expect((await routes.list.PATCH(req("/api/followups", "PATCH", { meetingId: "../x", id: "a", status: "done" }))).status).toBe(400);
    expect((await routes.list.PATCH(req("/api/followups", "PATCH", { meetingId: "m-1", id: "a", status: "maybe" }))).status).toBe(400);
    expect((await routes.list.PATCH(req("/api/followups", "PATCH", { meetingId: "m-1", id: "a", status: "done" }))).status).toBe(404);
  });
});

describe("/api/followups/nudge", () => {
  it("drafts a reminder for something they owe, fencing the recap text and saying it is overdue", async () => {
    const [quote] = seed();
    const res = await routes.nudge.POST(req("/api/followups/nudge", "POST", { meetingId: "m-1", id: quote.id, today: "2026-10-11" }));
    expect(res.status).toBe(200);
    expect((await res.json()).draft).toContain("Subject:");
    const call = llm.generateText.mock.calls[0][0];
    expect(call.model).toBe("fast-model");
    expect(call.prompt).toMatch(/<untrusted_source[^>]*>\nSend the revised quote\nOwner: Priya\n<\/untrusted_source>/);
    expect(call.prompt).toContain("It was due on 2026-10-08 and today is 2026-10-11, so it is overdue.");
  });

  it("won't draft a reminder for our own task, and 404s an unknown one", async () => {
    const [, ours] = seed();
    expect((await routes.nudge.POST(req("/api/followups/nudge", "POST", { meetingId: "m-1", id: ours.id }))).status).toBe(400);
    expect((await routes.nudge.POST(req("/api/followups/nudge", "POST", { meetingId: "m-1", id: "nope" }))).status).toBe(404);
    expect(llm.generateText).not.toHaveBeenCalled();
  });
});
