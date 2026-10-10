import os from "node:os";
import path from "node:path";

/** Shared between playwright.config.ts (which starts the server) and the tests. */
export const E2E_PORT = Number(process.env.E2E_PORT ?? 3210);
export const E2E_PASSWORD = "e2e-password-not-secret";
/**
 * The server runs from here, so its data/ folder is a scratch copy. It sits outside
 * test-results/, which Playwright empties after the server has started.
 */
export const E2E_DATA_ROOT = path.join(os.tmpdir(), `negoiq-e2e-${E2E_PORT}`);
/** One JSON line per mocked outside call (see e2e/mocks/preload.cjs). */
export const E2E_CALL_LOG = path.join(E2E_DATA_ROOT, "calls.jsonl");
