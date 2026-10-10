import { defineConfig, devices } from "@playwright/test";
import { E2E_CALL_LOG, E2E_DATA_ROOT, E2E_PASSWORD, E2E_PORT } from "./e2e/env";

/**
 * Browser tests: `npm run test:e2e`. Builds the app and starts it with Claude, Deepgram,
 * Tavily, ChromaDB and the local embedder replaced by fakes (e2e/mocks/preload.cjs),
 * so no keys or services are needed and nothing leaves the machine.
 * Set E2E_SKIP_BUILD=1 to reuse an existing `next build`.
 */
export default defineConfig({
  testDir: "./e2e",
  // The server's fakes (in-memory Chroma, call log) are shared, so run one test at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${E2E_PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        permissions: ["microphone"],
        launchOptions: {
          // A fake microphone (a steady tone) and no permission prompts.
          args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
        },
      },
    },
  ],
  webServer: {
    command: "node e2e/serve.mjs",
    url: `http://localhost:${E2E_PORT}/api/health`,
    timeout: 300_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      NODE_ENV: "production",
      E2E_PORT: String(E2E_PORT),
      E2E_DATA_ROOT,
      E2E_CALL_LOG,
      APP_ACCESS_PASSWORD: E2E_PASSWORD,
      ANTHROPIC_API_KEY: "sk-ant-e2e-fake",
      DEEPGRAM_API_KEY: "dg-e2e-fake",
      TAVILY_API_KEY: "tvly-e2e-fake",
      CHROMA_HOST: "localhost",
      RATE_LIMIT_DISABLED: "1",
      MEETING_RETENTION_DAYS: "0",
      MEETING_COST_CAP_USD: "",
      LOG_LEVEL: "warn",
    },
  },
});
