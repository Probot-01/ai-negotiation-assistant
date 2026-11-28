import fs from "node:fs";
import { test, expect, callsSince, currentMeetingId, dataFile, deepgramResult, setUpMeeting } from "./fixtures";

test.describe("a full meeting", () => {
  test("setup, research brief, live transcript with consent, recap, then delete", async ({ authedPage: page, deepgram }) => {
    const start = Date.now();
    // No tab is shared, so capture falls back to the (fake) microphone only.
    await page.addInitScript(() => {
      navigator.mediaDevices.getDisplayMedia = () => Promise.reject(new DOMException("No tab in tests", "NotAllowedError"));
    });

    // ── Setup and prep brief ──
    await setUpMeeting(page, "Acme Corp");
    const meetingId = await currentMeetingId(page);
    await expect(page.getByRole("heading", { name: "Pre-Meeting Brief" })).toBeVisible();
    await expect(page.getByText("Strategic Playbook")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Analysis Failed|Strategy Generation Failed/)).toHaveCount(0);
    const prepCalls = callsSince(start);
    expect(prepCalls.some((c) => c.service === "tavily")).toBe(true);
    expect(prepCalls.some((c) => c.service === "claude")).toBe(true);

    // ── Live: consent first, then audio flows and transcripts appear ──
    await page.getByRole("button", { name: "Start Listening" }).click();
    const dialog = page.getByRole("dialog", { name: "Tell everyone before you start" });
    await expect(dialog).toBeVisible();
    const startTranscribing = dialog.getByRole("button", { name: "Start transcribing" });
    await expect(startTranscribing).toBeDisabled();
    await dialog.getByLabel("Everyone on the call heard this and agreed to be transcribed.").check();
    await startTranscribing.click();
    await expect(dialog).toBeHidden();
    expect(fs.existsSync(dataFile("consent", meetingId))).toBe(true);

    await expect(page.getByRole("button", { name: "Stop Listening" })).toBeVisible();
    await deepgram.waitForAudio();

    deepgram.send(deepgramResult("We can do one hundred", { speaker: 1, isFinal: false }));
    deepgram.send(deepgramResult("We can do one hundred and ten thousand a year.", { speaker: 1 }));
    deepgram.send(deepgramResult("That is above our budget, we were thinking ninety six.", { speaker: 0 }));
    await expect(page.getByText("We can do one hundred and ten thousand a year.")).toBeVisible();
    await expect(page.getByText("That is above our budget, we were thinking ninety six.")).toBeVisible();
    await expect(page.getByText("We can do one hundred", { exact: true })).toHaveCount(0);
    expect(deepgram.audioFrames()).toBeGreaterThan(0);

    // ── Recap ──
    await page.getByRole("button", { name: /End Meeting/ }).click();
    await expect(page).toHaveURL(/\/recap$/);
    await expect(page.getByText("Executive Summary")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Error" })).toHaveCount(0);

    // ── Delete ──
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Delete this meeting's data" }).click();
    await expect(page).toHaveURL(/\/setup/);
    // A deliberate delete shouldn't land on the "set up a meeting first" error.
    expect.soft(page.url()).not.toContain("error=missing_data");
    expect(await page.evaluate(() => localStorage.getItem("meetingId"))).toBeNull();
    for (const subdir of ["graphs", "outcomes", "consent", "feedback", "activity", "usage"]) {
      expect(fs.existsSync(dataFile(subdir, meetingId)), `data/${subdir}/${meetingId}.json`).toBe(false);
    }
    const chromaOps = callsSince(start).filter((c) => c.service === "chroma");
    if (chromaOps.some((c) => c.op === "upsert")) {
      expect(chromaOps.some((c) => c.op === "deleteCollection")).toBe(true);
    }
  });

  test("the live transcript survives a dropped Deepgram connection", async ({ authedPage: page, deepgram }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getDisplayMedia = () => Promise.reject(new DOMException("No tab in tests", "NotAllowedError"));
    });
    await setUpMeeting(page, "Globex");
    await page.getByRole("button", { name: "Start Listening" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "Start transcribing" }).click();
    await deepgram.waitForAudio();
    deepgram.send(deepgramResult("First line before the drop."));
    await expect(page.getByText("First line before the drop.")).toBeVisible();

    await deepgram.drop();
    await expect.poll(() => deepgram.connections(), { timeout: 15_000 }).toBe(2);
    await deepgram.waitForAudio();
    deepgram.send(deepgramResult("Second line after reconnecting."));
    await expect(page.getByText("Second line after reconnecting.")).toBeVisible();
    await expect(page.getByText("First line before the drop.")).toBeVisible();

    // A refresh mid-meeting asks first, then keeps the transcript and offers to carry on.
    let warned = false;
    page.once("dialog", (d) => {
      warned = d.type() === "beforeunload";
      void d.accept();
    });
    await page.reload();
    await expect(page.getByText("First line before the drop.")).toBeVisible();
    await expect(page.getByText("Second line after reconnecting.")).toBeVisible();
    expect(warned).toBe(true);
    await expect(page.getByText("Listening stopped when the page reloaded.")).toBeVisible();
    await page.getByRole("button", { name: "Start listening again" }).click();
    await expect.poll(() => deepgram.connections(), { timeout: 15_000 }).toBe(3);
    await expect(page.getByText("Listening stopped when the page reloaded.")).toHaveCount(0);
  });

  test("the privacy page deletes the open meeting's data", async ({ authedPage: page }) => {
    await setUpMeeting(page, "Initech");
    const meetingId = await currentMeetingId(page);
    await page.goto("/privacy");
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Delete this meeting's data" }).click();
    await expect(page).toHaveURL(/\/setup$/);
    expect(await page.evaluate(() => localStorage.getItem("meetingId"))).toBeNull();
    const res = await page.request.get(`/api/consent?meetingId=${meetingId}`);
    expect(res.ok()).toBeTruthy();
  });
});

test("every Deepgram token request mints a fresh temporary key", async ({ authedPage: page }) => {
  // Each key only lives 10 minutes, so a cached key breaks transcription for everyone once it expires.
  const first = await (await page.request.get("/api/deepgram/token")).json();
  const second = await (await page.request.get("/api/deepgram/token")).json();
  expect(first.key).toBeTruthy();
  expect(second.key).not.toBe(first.key);
});
