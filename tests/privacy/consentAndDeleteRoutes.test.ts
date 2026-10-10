import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const chroma = vi.hoisted(() => ({ deleteMeetingCollection: vi.fn(), meetingCollectionExists: vi.fn() }));
vi.mock("@/lib/db/vectorStore", () => ({
  deleteMeetingCollection: chroma.deleteMeetingCollection,
  meetingCollectionExists: chroma.meetingCollectionExists,
}));

// data/ is resolved from process.cwd() when the modules load, so point cwd at a temp dir first.
let tmpRoot: string;
let routes: {
  consent: typeof import("@/app/api/consent/route");
  del: typeof import("@/app/api/delete/route");
};

beforeEach(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.spyOn(console, "error").mockImplementation(() => {});
  chroma.deleteMeetingCollection.mockReset().mockResolvedValue("deleted");
  chroma.meetingCollectionExists.mockReset().mockResolvedValue(false);
  vi.resetModules();
  routes = {
    consent: await import("@/app/api/consent/route"),
    del: await import("@/app/api/delete/route"),
  };
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const dataFile = (subdir: string, id: string) => path.join(tmpRoot, "data", subdir, `${id}.json`);

function writeDataFile(subdir: string, id: string, content: unknown = {}) {
  fs.mkdirSync(path.join(tmpRoot, "data", subdir), { recursive: true });
  fs.writeFileSync(dataFile(subdir, id), JSON.stringify(content));
}

function postConsent(body: unknown) {
  return routes.consent.POST(
    new NextRequest("http://localhost/api/consent", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    })
  );
}

const deleteMeeting = (id: string) =>
  routes.del.DELETE(new NextRequest(`http://localhost/api/delete?meetingId=${encodeURIComponent(id)}`, { method: "DELETE" }));

describe("POST /api/consent", () => {
  it("appends a timestamped record to data/consent/<id>.json", async () => {
    const res = await postConsent({ meetingId: "m1", method: "spoken", announcement: "  Is everyone OK?  " });
    expect(res.status).toBe(200);
    await postConsent({ meetingId: "m1", method: "chat", announcement: "Second time" });

    const log = JSON.parse(fs.readFileSync(dataFile("consent", "m1"), "utf8"));
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ meetingId: "m1", method: "spoken", announcement: "Is everyone OK?" });
    expect(new Date(log[0].confirmedAt).toString()).not.toBe("Invalid Date");
    expect(log[1].method).toBe("chat");
  });

  it.each([
    ["a traversal meetingId", { meetingId: "../../package", method: "spoken", announcement: "x" }],
    ["an unknown method", { meetingId: "m1", method: "email", announcement: "x" }],
    ["a blank announcement", { meetingId: "m1", method: "spoken", announcement: "   " }],
    ["an oversized announcement", { meetingId: "m1", method: "spoken", announcement: "x".repeat(2001) }],
  ])("rejects %s with 400 and writes nothing", async (_label, body) => {
    const res = await postConsent(body);
    expect(res.status).toBe(400);
    expect(fs.existsSync(path.join(tmpRoot, "data", "consent"))).toBe(false);
  });

  it("GET returns the meeting's consent log", async () => {
    await postConsent({ meetingId: "m2", method: "both", announcement: "hello" });
    const res = await routes.consent.GET(new NextRequest("http://localhost/api/consent?meetingId=m2"));
    expect((await res.json()).records).toHaveLength(1);
  });
});

describe("DELETE /api/delete", () => {
  it("removes the Chroma collection and every per-meeting file", async () => {
    for (const subdir of ["graphs", "outcomes", "consent", "activity"]) writeDataFile(subdir, "m3");
    writeDataFile("outcomes", "other-meeting");

    const res = await deleteMeeting("m3");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ removedSearchIndex: true, removedFiles: ["graphs", "outcomes", "consent", "activity"] });
    expect(chroma.deleteMeetingCollection).toHaveBeenCalledWith("m3");
    for (const subdir of ["graphs", "outcomes", "consent", "activity"]) {
      expect(fs.existsSync(dataFile(subdir, "m3"))).toBe(false);
    }
    expect(fs.existsSync(dataFile("outcomes", "other-meeting"))).toBe(true);
  });

  it("succeeds when the meeting has nothing stored", async () => {
    chroma.deleteMeetingCollection.mockResolvedValue("not_found");
    const res = await deleteMeeting("never-saved");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ removedSearchIndex: false, removedFiles: [] });
  });

  it("rejects traversal ids without touching anything", async () => {
    writeDataFile("outcomes", "victim");
    const res = await deleteMeeting("../outcomes/victim");
    expect(res.status).toBe(400);
    expect(chroma.deleteMeetingCollection).not.toHaveBeenCalled();
    expect(fs.existsSync(dataFile("outcomes", "victim"))).toBe(true);
  });

  it("returns 503 and keeps every file when Chroma stays unreachable", async () => {
    vi.useFakeTimers();
    writeDataFile("graphs", "m4");
    chroma.deleteMeetingCollection.mockRejectedValue(new Error("fetch failed"));
    const pending = deleteMeeting("m4");
    await vi.runAllTimersAsync();
    const res = await pending;
    vi.useRealTimers();

    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/search database/);
    expect(chroma.deleteMeetingCollection).toHaveBeenCalledTimes(3);
    expect(fs.existsSync(dataFile("graphs", "m4"))).toBe(true);
  });

  it("returns 503 when the collection is still there after deleting", async () => {
    vi.useFakeTimers();
    chroma.meetingCollectionExists.mockResolvedValue(true);
    const pending = deleteMeeting("m5");
    await vi.runAllTimersAsync();
    const res = await pending;
    vi.useRealTimers();
    expect(res.status).toBe(503);
  });

  it("recovers when Chroma fails once and then works", async () => {
    vi.useFakeTimers();
    writeDataFile("outcomes", "m6");
    chroma.deleteMeetingCollection.mockRejectedValueOnce(new Error("ECONNRESET")).mockResolvedValue("deleted");
    const pending = deleteMeeting("m6");
    await vi.runAllTimersAsync();
    const res = await pending;
    vi.useRealTimers();
    expect(res.status).toBe(200);
    expect(fs.existsSync(dataFile("outcomes", "m6"))).toBe(false);
  });
});
