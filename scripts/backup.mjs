#!/usr/bin/env node
/**
 * npm run backup [-- --skip-chroma]
 *
 * Makes one backup now: data/ plus every ChromaDB collection, as
 * BACKUP_DIR/negoiq-backup-<time>.tar.gz (default data/backups). Keeps the
 * newest BACKUP_KEEP (default 7). The running server also does this once a day.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { backupDir, backupKeep, createBackup, createChromaClient, defaultDataDir } from "./backup-core.mjs";
import { loadEnv } from "./smoke.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = loadEnv(root);
const skipChroma = process.argv.includes("--skip-chroma");
const dataDir = defaultDataDir(root);

try {
  const result = await createBackup({
    dataDir,
    outDir: backupDir(env, dataDir),
    keep: backupKeep(env) || Number.MAX_SAFE_INTEGER,
    chroma: skipChroma ? null : await createChromaClient(env),
  });
  console.log(`Backup written: ${result.file} (${Math.round(result.bytes / 1024)} KB)`);
  if (result.manifest.chroma.included) {
    console.log(`Search index: ${result.manifest.chroma.collections} collections, ${result.manifest.chroma.records} records`);
  } else if (!skipChroma) {
    console.warn(`Search index NOT included: ${result.chromaError}. Is ChromaDB running? Use --skip-chroma to back up data/ only.`);
    process.exitCode = 2;
  }
  for (const old of result.pruned) console.log(`Removed old backup: ${path.basename(old)}`);
} catch (error) {
  console.error(`Backup failed: ${error?.message ?? error}`);
  process.exit(1);
}
