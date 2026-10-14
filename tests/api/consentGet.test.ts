import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchConsentOnRecord } from "@/components/consent/consentStatus";

// data/ is resolved from process.cwd() when the modules load, so point cwd at a temp dir first.
let tmpRoot: string;
let route: typeof import("@/app/api/consent/route");

beforeEach(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-consent-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.resetModules();
  route = await import("@/app/api/consent/route");
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const get = (meetingId: string) => route.GET(new NextRequest(`http://localhost/api/consent?meetingId=${encodeURIComponent(meetingId)}`));

describe("GET /api/consent", () => {
  it("says consent isn't on record for a new meeting", async () => {
    const res = await get("fresh-meeting");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ consented: false, records: [] });
  });

  it("says consent is on record once it was confirmed", async () => {
    const body = { meetingId: "m1", method: "spoken", announcement: "This call is transcribed." };
    await route.POST(new NextRequest("http://localhost/api/consent", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    const data = await (await get("m1")).json();
    expect(data.consented).toBe(true);
    expect(data.records).toHaveLength(1);
  });

  it("rejects a bad meetingId", async () => {
    expect((await get("../x")).status).toBe(400);
  });
});

describe("fetchConsentOnRecord", () => {
  const respond = (status: number, body: unknown) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("treats consent on record as given", async () => {
    const fetchImpl = respond(200, { consented: true, records: [{}] });
    expect(await fetchConsentOnRecord("m1", fetchImpl)).toBe(true);
    expect((fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]).toBe("/api/consent?meetingId=m1");
  });

  it("asks again when nothing is on record or the check fails", async () => {
    expect(await fetchConsentOnRecord("m1", respond(200, { consented: false, records: [] }))).toBe(false);
    expect(await fetchConsentOnRecord("m1", respond(500, { error: "x" }))).toBe(false);
    const offline = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect(await fetchConsentOnRecord("m1", offline)).toBe(false);
  });
});
