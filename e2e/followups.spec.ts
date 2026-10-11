import { test, expect, deepgramResult, setUpMeeting } from "./fixtures";

test("action items from the recap can be ticked off on the Follow-ups page", async ({ authedPage: page, deepgram }) => {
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
  deepgram.send(deepgramResult("We will send the revised quote by Friday.", { speaker: 1 }));
  await expect(page.getByText("We will send the revised quote by Friday.", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: /End Meeting/ }).click();
  await expect(page.getByText("Executive Summary")).toBeVisible({ timeout: 30_000 });

  // Ticking an item on the recap carries over to the Follow-ups page.
  const firstTick = page.getByRole("checkbox", { name: /^Done: / }).first();
  await firstTick.check();
  await expect(firstTick).toBeChecked();

  await page.getByRole("link", { name: "Track in Follow-ups" }).click();
  await page.waitForURL("**/followups");
  const done = page.getByRole("region", { name: /^Done \(1\)/ });
  await expect(done).toBeVisible();

  // And back again: reopening survives a reload.
  await done.getByRole("checkbox").click();
  await expect(page.getByRole("region", { name: /^Done/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("region", { name: /^Done/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^No date agreed/ })).toBeVisible();
});
