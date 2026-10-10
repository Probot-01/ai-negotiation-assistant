import { test, expect } from "@playwright/test";
import { E2E_PASSWORD } from "./env";

test.describe("password login", () => {
  test("sends a signed-out visitor to the login page and back after signing in", async ({ page }) => {
    await page.goto("/privacy");
    await expect(page).toHaveURL(/\/login\?next=%2Fprivacy$/);

    await page.getByPlaceholder("Password").fill("wrong password");
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page.getByText(/incorrect|invalid|wrong/i)).toBeVisible();
    await expect(page).toHaveURL(/\/login/);

    await page.getByPlaceholder("Password").fill(E2E_PASSWORD);
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("ignores an off-site next= after signing in", async ({ page }) => {
    await page.goto("/login?next=//evil.example.com/steal");
    await page.getByPlaceholder("Password").fill(E2E_PASSWORD);
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page).toHaveURL(/^http:\/\/localhost:\d+\/$/);
  });

  test("API routes answer 401 without a session", async ({ request }) => {
    const res = await request.get("/api/meetings");
    expect(res.status()).toBe(401);
    const health = await request.get("/api/health");
    expect(health.status()).toBe(200);
  });
});
