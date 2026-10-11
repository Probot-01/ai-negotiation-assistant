import { test, expect, deepgramResult } from "./fixtures";

test("names each voice on their side and sends the names to the coach", async ({ authedPage: page, deepgram }) => {
  // Mic only: Deepgram tells the voices apart.
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = () => Promise.reject(new DOMException("No tab in tests", "NotAllowedError"));
  });

  await page.goto("/setup");
  await page.getByLabel("Main goal").fill("Close a 12-month contract at $4,000 a month");
  await page.getByLabel("Walk-away point").fill("Won't go below $2,500 a month");
  await page.getByLabel("Counterparty company").fill("Acme Corp");
  await page.getByLabel("Contact name").fill("Priya Shah, Raj Mehta");
  await page.getByLabel("Contact role").fill("CFO, Procurement");
  await page.getByRole("button", { name: /Continue to the brief/ }).click();
  await page.waitForURL("**/meeting");

  await page.getByRole("button", { name: "Start Listening" }).click();
  const dialog = page.getByRole("dialog", { name: "Tell everyone before you start" });
  await dialog.getByLabel("Everyone on the call heard this and agreed to be transcribed.").check();
  await dialog.getByRole("button", { name: "Start transcribing" }).click();
  await deepgram.waitForAudio();

  deepgram.send(deepgramResult("Thanks for making time today.", { speaker: 0 }));
  deepgram.send(deepgramResult("Our budget tops out at three thousand.", { speaker: 1 }));
  deepgram.send(deepgramResult("And we need it live by March.", { speaker: 2 }));
  await expect(page.getByText("And we need it live by March.", { exact: true })).toBeVisible();

  // Two unnamed voices: the panel opens by itself and the transcript numbers them.
  await expect(page.getByRole("button", { name: /Their side: 2 voices · 2 unnamed/ })).toBeVisible();
  await expect(page.getByText("Speaker 1", { exact: true }).first()).toBeVisible();

  // One click on a contact from the setup, one typed by hand.
  await page.getByRole("button", { name: "Priya Shah (CFO)" }).first().click();
  await page.getByLabel("Speaker 2 name").fill("Raj");
  await expect(page.getByText("Priya Shah (CFO)", { exact: true })).toBeVisible();
  await expect(page.getByText("Raj", { exact: true })).toBeVisible();
  await page.getByLabel("Speaker 1 part in the deal").selectOption("decision maker");

  // The next call to the coach carries the names.
  const request = page.waitForRequest(
    (r) => r.url().endsWith("/api/analyze") && r.method() === "POST" && Boolean(r.postDataJSON()?.speakerNames?.["1"])
  );
  deepgram.send(deepgramResult("We could do two thousand eight hundred.", { speaker: 1 }));
  const body = (await request).postDataJSON();
  expect(body.speakerNames).toEqual({ "1": "Priya Shah, CFO", "2": "Raj" });
  expect(body.speakerRoles).toEqual({ "1": "decision maker" });

  // Names survive a refresh.
  await page.reload();
  await expect(page.getByText("Priya Shah (CFO)", { exact: true }).first()).toBeVisible();

  // The recap lists the people on their side with the part the user gave them.
  const recapRequest = page.waitForRequest((r) => r.url().endsWith("/api/recap") && r.method() === "POST");
  await page.getByRole("button", { name: /End Meeting/ }).click();
  expect((await recapRequest).postDataJSON().people).toEqual([
    expect.objectContaining({ name: "Priya Shah, CFO", dealRole: "decision maker", stance: "unclear" }),
    expect.objectContaining({ name: "Raj", stance: "unclear" }),
  ]);
  const finalTerms = page.getByRole("region", { name: "Final Terms" });
  await expect(finalTerms.getByText("Priya Shah, CFO", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(finalTerms.getByText("decision maker", { exact: true })).toBeVisible();
});
