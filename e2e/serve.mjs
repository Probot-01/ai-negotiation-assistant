/**
 * Builds the app (unless E2E_SKIP_BUILD=1) and starts it on E2E_PORT with every outside service
 * mocked by e2e/mocks/preload.cjs. Used as Playwright's webServer; works the same on Windows.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
const port = process.env.E2E_PORT ?? "3210";

if (process.env.E2E_SKIP_BUILD !== "1") {
  const build = spawnSync(process.execPath, [nextBin, "build"], { cwd: root, stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

// The app keeps per-meeting files under <cwd>/data, so the server runs from a scratch folder
// (given to the tests as E2E_DATA_ROOT) and never touches the real data/ folder.
const dataRoot = process.env.E2E_DATA_ROOT;
if (!dataRoot) throw new Error("E2E_DATA_ROOT is not set; start the tests with npm run test:e2e");
fs.rmSync(dataRoot, { recursive: true, force: true });
fs.mkdirSync(dataRoot, { recursive: true });

// Forward slashes: NODE_OPTIONS treats a backslash inside quotes as an escape (Windows paths).
const preload = path.join(root, "e2e", "mocks", "preload.cjs").replace(/\\/g, "/");
const server = spawn(process.execPath, [nextBin, "start", root, "-p", port], {
  cwd: dataRoot,
  stdio: "inherit",
  env: {
    ...process.env,
    NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require "${preload}"`.trim(),
  },
});
const stop = () => server.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
server.on("exit", (code) => process.exit(code ?? 0));
