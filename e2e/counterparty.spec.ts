import { randomUUID } from "node:crypto";
import { test, expect, setUpMeeting } from "./fixtures";

test("the prep brief shows earlier meetings with the same counterparty", async ({ authedPage: page }) => {
  const tag = randomUUID().slice(0, 6);
  const company = `Repeat Co ${tag}`;
  const res = await page.request.post("/api/outcome", {
    data: {
      meetingId: randomUUID(),
      achievedGoal: "No",
      finalOutcome: `They held at list price ${tag}`,
      whatToImprove: `Open with the competitor quote ${tag}`,
      setup: { counterpartyCompany: `${company} Inc.`, counterpartyContact: "Jordan Lee", meetingTopic: "First renewal" },
      strategy: {},
      recap: { outcome: "x", whatWorked: "Asking about their year end", commitmentsUs: [], commitmentsThem: [], actionItems: [] },
      allowTraining: false,
    },
  });
  expect(res.ok()).toBeTruthy();

  await setUpMeeting(page, company);
  const panel = page.getByTestId("counterparty-history");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByText(/You've met them once before \(Jordan Lee\)/)).toBeVisible();
  await expect(panel.getByText(`They held at list price ${tag}`)).toBeVisible();
  await expect(panel.getByText(`Open with the competitor quote ${tag}`)).toBeVisible();
});
