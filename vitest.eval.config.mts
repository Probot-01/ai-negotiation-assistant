import path from "path";
import { defineConfig } from "vitest/config";

/** `npm run eval`: calls the real Claude API, so it is kept apart from `npm test`. */
export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, ".") },
  },
  test: {
    environment: "node",
    include: ["evals/**/*.eval.ts"],
    testTimeout: 15 * 60_000,
    restoreMocks: true,
  },
});
