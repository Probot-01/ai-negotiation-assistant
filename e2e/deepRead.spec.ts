import fs from "fs";
import { test, expect, deepgramResult, setUpMeeting, currentMeetingId, dataFile } from "./fixtures";

test("the deep read reads the live transcript, then the whole meeting on the recap", async ({ authedPage: page, deepgram }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = () => Promise.reject(new DOMException("No tab in tests", "NotAllowedError"));
  });
  await setUpMeeting(page, "Acme Corp");
  await expect(page.getByText("Strategic Playbook")).toBeVisible({ timeout: 30_000 });
  const panel = page.getByTestId("deep-read");
  await expect(panel.getByRole("button", { name: "Read now" })).toBeDisabled();

  await page.getByRole("button", { name: "Start Listening" }).click();
  const dialog = page.getByRole("dialog", { name: "Tell everyone before you start" });
  await dialog.getByLabel("Everyone on the call heard this and agreed to be transcribed.").check();
  await dialog.getByRole("button", { name: "Start transcribing" }).click();
  await deepgram.waitForAudio();

  deepgram.send(deepgramResult("Thanks for making time. We want to renew, but the price has to make sense for both of us this year.", { speaker: 0 }));
  deepgram.send(deepgramResult("Our budget closes Friday and we can do 3000 a month. The board also wants the rollout finished before the audit in March, so timing matters a lot to us.", { speaker: 1 }));
  await expect(page.getByText("so timing matters a lot to us.")).toBeVisible();

  const liveRequest = page.waitForRequest((r) => r.url().endsWith("/api/intel") && r.method() === "POST");
  await panel.getByRole("button", { name: "Read now" }).click();
  const live = (await liveRequest).postDataJSON();
  expect(live.mode).toBe("live");
  expect(live.transcript).toContain("Counterparty: Our budget closes Friday");
  expect(live.setup.counterpartyCompany).toBe("Acme Corp");

  // The fake Claude's placeholder quotes aren't in the transcript, so its "fact" is shown as unverified.
  await expect(panel.getByTestId("intel-headline")).toContainText("Mock headline");
  await expect(panel.getByTestId("intel-insight").first()).toContainText("quote not found");
  await expect(panel.getByText(/^Updated /)).toBeVisible();

  const meetingId = await currentMeetingId(page);
  const finalRequest = page.waitForRequest((r) => r.url().endsWith("/api/intel") && r.method() === "POST");
  await page.getByRole("button", { name: /End Meeting/ }).click();
  expect((await finalRequest).postDataJSON().mode).toBe("final");

  const recapIntel = page.getByTestId("recap-intel");
  await expect(recapIntel.getByText("Negotiation intelligence")).toBeVisible({ timeout: 30_000 });
  await expect(recapIntel.getByTestId("intel-headline")).toContainText("Mock headline");
  await expect(recapIntel.getByText("How positions moved")).toBeVisible();

  const saved = JSON.parse(fs.readFileSync(dataFile("intel", meetingId), "utf8"));
  expect(saved.live.mode).toBe("live");
  expect(saved.final.mode).toBe("final");

  // A refresh shows the saved read instead of paying for a new one.
  let posted = false;
  page.on("request", (r) => {
    if (r.url().endsWith("/api/intel") && r.method() === "POST") posted = true;
  });
  await page.reload();
  await expect(page.getByTestId("recap-intel").getByTestId("intel-headline")).toContainText("Mock headline", { timeout: 30_000 });
  expect(posted).toBe(false);
});
