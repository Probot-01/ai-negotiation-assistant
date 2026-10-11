import { test, expect, deepgramResult, setUpMeeting } from "./fixtures";

test("the live deal sheet and concessions carry into the recap", async ({ authedPage: page, deepgram }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = () => Promise.reject(new DOMException("No tab in tests", "NotAllowedError"));
  });
  await setUpMeeting(page, "Acme Corp");
  await expect(page.getByText("Strategic Playbook")).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "Start Listening" }).click();
  const dialog = page.getByRole("dialog", { name: "Tell everyone before you start" });
  await dialog.getByLabel("Everyone on the call heard this and agreed to be transcribed.").check();
  await dialog.getByRole("button", { name: "Start transcribing" }).click();
  await deepgram.waitForAudio();

  // A number from their side is analyzed right away; the fake Claude fills the deal sheet.
  deepgram.send(deepgramResult("We can do 3000 a month if you sign this week.", { speaker: 1 }));
  await expect(page.getByText(/^Mock term:/).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });

  const recapRequest = page.waitForRequest((r) => r.url().endsWith("/api/recap") && r.method() === "POST");
  await page.getByRole("button", { name: /End Meeting/ }).click();
  const body = (await recapRequest).postDataJSON();
  expect(body.dealSheet.length).toBeGreaterThan(0);
  expect(body.concessions.length).toBeGreaterThan(0);

  await expect(page.getByText("Executive Summary")).toBeVisible({ timeout: 30_000 });
  const finalTerms = page.getByRole("region", { name: "Final Terms" });
  await expect(finalTerms).toBeVisible();
  await expect(finalTerms.getByText(/^Mock term:/).first()).toBeVisible();
  await expect(finalTerms.getByText(/You gave \d+ concession/)).toBeVisible();
});
