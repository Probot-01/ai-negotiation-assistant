import { test, expect } from "./fixtures";

test("the meeting language picked in setup reaches Deepgram and is remembered", async ({ authedPage: page, deepgram }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = () => Promise.reject(new DOMException("No tab in tests", "NotAllowedError"));
  });

  await page.goto("/setup");
  await expect(page.getByLabel("Meeting language")).toHaveValue("en-IN");
  await page.getByLabel("Main goal").fill("Agree a rent of 30,000 a month");
  await page.getByLabel("Counterparty company").fill("Sharma Properties");
  await page.getByLabel("Meeting language").selectOption("multi");
  await page.getByRole("button", { name: /Continue to the brief/ }).click();
  await page.waitForURL("**/meeting");

  await page.getByRole("button", { name: "Start Listening" }).click();
  const dialog = page.getByRole("dialog", { name: "Tell everyone before you start" });
  await dialog.getByLabel("Everyone on the call heard this and agreed to be transcribed.").check();
  await dialog.getByRole("button", { name: "Start transcribing" }).click();
  await deepgram.waitForAudio();

  const params = new URL(deepgram.lastUrl() ?? "").searchParams;
  expect(params.get("model")).toBe("nova-3");
  expect(params.get("language")).toBe("multi");

  // The next new meeting starts with the same language.
  await page.goto("/setup");
  await expect(page.getByLabel("Meeting language")).toHaveValue("multi");
});
