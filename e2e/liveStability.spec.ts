import { test, expect, deepgramResult, setUpMeeting } from "./fixtures";
import type { Page } from "@playwright/test";

/** Starts listening on the (fake) microphone, with consent. */
async function startListening(page: Page) {
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = () => Promise.reject(new DOMException("No tab in tests", "NotAllowedError"));
  });
  await setUpMeeting(page, "Hooli");
  await page.getByRole("button", { name: "Start Listening" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Start transcribing" }).click();
}

test.describe("live call problems are named on screen", () => {
  test("Claude overloaded: a banner says tips are delayed, and it clears when Claude is back", async ({ authedPage: page, deepgram }) => {
    // No live stream, so every analysis result comes back on the POST.
    await page.route("**/api/analyze/stream**", (route) => route.abort());
    let failing = true;
    await page.route("**/api/analyze", async (route) => {
      if (!failing) return route.fallback();
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Live monitor agent failed", reason: "overloaded" }),
      });
    });

    await startListening(page);
    await deepgram.waitForAudio();
    deepgram.send(deepgramResult("We need the price to come down."));
    await expect(page.getByText("We need the price to come down.")).toBeVisible();
    deepgram.send(deepgramResult("And faster delivery too."));

    const banner = page.getByTestId("service-banner");
    await expect(banner.getByText("Claude is overloaded right now, so tips are delayed.")).toBeVisible({ timeout: 20_000 });

    failing = false;
    deepgram.send(deepgramResult("Can you do that?"));
    await expect(banner.getByText(/Claude is overloaded/)).toHaveCount(0, { timeout: 20_000 });
  });

  test("offline: the banner says so and audio is kept; back online it clears", async ({ authedPage: page, deepgram, context }) => {
    await startListening(page);
    await deepgram.waitForAudio();
    await context.setOffline(true);
    await expect(page.getByText("You're offline.")).toBeVisible();
    await expect(page.getByText(/Audio is kept/)).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByText("You're offline.")).toHaveCount(0);
  });

  test("the server not answering is named, and clears once it answers again", async ({ authedPage: page, deepgram }) => {
    await page.route("**/api/analyze/stream**", (route) => route.abort());
    let down = true;
    await page.route("**/api/analyze", (route) => (down ? route.fulfill({ status: 502, body: "Bad Gateway" }) : route.fallback()));
    await page.route("**/api/health", (route) => (down ? route.fulfill({ status: 502, body: "Bad Gateway" }) : route.fallback()));

    await startListening(page);
    await deepgram.waitForAudio();
    deepgram.send(deepgramResult("Hello there."));
    await expect(page.getByText("Can't reach the NegotiationIQ server.")).toBeVisible({ timeout: 15_000 });

    down = false;
    await expect(page.getByText("Can't reach the NegotiationIQ server.")).toHaveCount(0, { timeout: 15_000 });
  });

  test("shows what the meeting has cost so far", async ({ authedPage: page, deepgram }) => {
    await startListening(page);
    await deepgram.waitForAudio();
    const cost = page.getByTestId("meeting-cost");
    await expect(cost).toContainText("Cost so far:");
    await expect(cost).toContainText("Claude $");
    // Each second listened counts a second of audio; after a few seconds speech has a cost.
    await expect(cost).toContainText(/speech ~\$0\.00[1-9]/, { timeout: 20_000 });
  });
});
