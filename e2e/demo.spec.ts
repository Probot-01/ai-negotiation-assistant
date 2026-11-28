import { test, expect, callsSince } from "./fixtures";

test("the demo meeting opens the prep brief without running research, then debriefs", async ({ authedPage: page }) => {
  const start = Date.now();
  await page.goto("/");
  await page.getByRole("link", { name: "Try a demo meeting" }).click();
  await expect(page).toHaveURL(/\/demo$/);
  await page.getByRole("button", { name: "Load the demo meeting" }).click();
  await expect(page.getByText("Demo meeting loaded")).toBeVisible();

  await page.getByRole("link", { name: /1\. Prep brief/ }).click();
  await expect(page).toHaveURL(/\/meeting$/);
  await expect(page.getByRole("heading", { name: "Pre-Meeting Brief" })).toBeVisible();
  await expect(page.getByText("Trackwise").first()).toBeVisible();
  await expect(page.getByText("Analysis Failed")).toHaveCount(0);
  // The playbook-based plan: deal type, trades and the lines to open with.
  const plan = page.getByTestId("negotiation-plan");
  await expect(plan.getByText("Balanced: both the deal and the relationship matter")).toBeVisible();
  await expect(plan.getByText("Say this early (accusation audit)")).toBeVisible();
  await expect(plan.getByText(/using the RouteHub quote to squeeze you/)).toBeVisible();
  // The brief is pre-written: no web search and no Claude calls.
  expect(callsSince(start).filter((c) => c.service === "tavily" || c.service === "claude")).toEqual([]);

  await page.goto("/demo");
  await page.getByRole("link", { name: /3\. Debrief/ }).click();
  await expect(page).toHaveURL(/\/recap$/);
  await expect(page.getByText("Executive Summary")).toBeVisible();
  await expect(page.getByTestId("skill-review").getByText("Negotiation Skills")).toBeVisible();
  expect(callsSince(start).some((c) => c.service === "claude")).toBe(true);
});
