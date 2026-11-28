import fs from "node:fs";
import path from "node:path";
import { test as base, expect, type Page, type WebSocketRoute } from "@playwright/test";
import { E2E_CALL_LOG, E2E_DATA_ROOT, E2E_PASSWORD } from "./env";

export { expect };

export interface MockedCall {
  service: "claude" | "tavily" | "deepgram" | "chroma";
  [key: string]: unknown;
}

/** Mocked outside calls the server has made since the test started. */
export function callsSince(start: number): MockedCall[] {
  if (!fs.existsSync(E2E_CALL_LOG)) return [];
  return fs
    .readFileSync(E2E_CALL_LOG, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((c) => Date.parse(c.at) >= start);
}

export const dataFile = (subdir: string, meetingId: string) => path.join(E2E_DATA_ROOT, "data", subdir, `${meetingId}.json`);

export async function currentMeetingId(page: Page): Promise<string> {
  const id = await page.evaluate(() => localStorage.getItem("meetingId"));
  if (!id) throw new Error("No meetingId in localStorage");
  return id;
}

/** Fills the setup form with the two required fields plus a walk-away point and submits it. */
export async function setUpMeeting(page: Page, company = "Acme Corp") {
  await page.goto("/setup");
  await page.getByLabel("Main goal").fill("Close a 12-month contract at $4,000 a month");
  await page.getByLabel("Walk-away point").fill("Won't go below $2,500 a month");
  await page.getByLabel("Counterparty company").fill(company);
  await page.getByRole("button", { name: /Continue to the brief/ }).click();
  await page.waitForURL("**/meeting");
}

/** A Deepgram "Results" message, shaped like the live API's. */
export function deepgramResult(text: string, { speaker = 0, isFinal = true, channel = 0 } = {}) {
  return JSON.stringify({
    type: "Results",
    channel_index: [channel, 1],
    is_final: isFinal,
    speech_final: isFinal,
    channel: { alternatives: [{ transcript: text, confidence: 0.98, words: text.split(" ").map((w) => ({ word: w, speaker })) }] },
  });
}

export interface FakeDeepgram {
  /** Binary audio frames the browser has sent. */
  audioFrames: () => number;
  /** Resolves once the browser has sent audio. */
  waitForAudio: () => Promise<void>;
  send: (message: string) => void;
  /** Closes the socket from the "server" side, like a network drop. */
  drop: () => Promise<void>;
  connections: () => number;
  /** The URL of the latest connection, with the query the app sent to Deepgram. */
  lastUrl: () => string | null;
}

type Fixtures = {
  /** A page that is already signed in. */
  authedPage: Page;
  /** Intercepts wss://api.deepgram.com in the browser. Nothing reaches Deepgram. */
  deepgram: FakeDeepgram;
};

export const test = base.extend<Fixtures>({
  authedPage: async ({ page }, use) => {
    const res = await page.request.post("/api/auth/login", { data: { password: E2E_PASSWORD } });
    expect(res.ok()).toBeTruthy();
    // Any uncaught exception in the browser fails the test.
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await use(page);
    expect(pageErrors, "uncaught errors in the page").toEqual([]);
  },
  deepgram: async ({ page }, use) => {
    let frames = 0;
    let current: WebSocketRoute | null = null;
    let connections = 0;
    let lastUrl: string | null = null;
    let audioWaiters: Array<() => void> = [];
    await page.routeWebSocket(/^wss:\/\/api\.deepgram\.com\/v1\/listen/, (ws) => {
      connections++;
      lastUrl = ws.url();
      current = ws;
      ws.onMessage((message) => {
        if (typeof message === "string") return; // KeepAlive / CloseStream
        frames++;
        // Like real Deepgram, answer streamed audio about once a second even when nobody speaks,
        // so the app's dead-socket check sees a live connection.
        if (frames % 10 === 0) ws.send(deepgramResult("", { isFinal: false }));
        audioWaiters.forEach((resolve) => resolve());
        audioWaiters = [];
      });
    });
    await use({
      audioFrames: () => frames,
      waitForAudio: () =>
        frames > 0 ? Promise.resolve() : new Promise<void>((resolve) => audioWaiters.push(resolve)),
      send: (message) => {
        if (!current) throw new Error("Deepgram socket is not open");
        current.send(message);
      },
      drop: async () => {
        await current?.close({ code: 1011, reason: "e2e drop" });
      },
      connections: () => connections,
      lastUrl: () => lastUrl,
    });
  },
});
