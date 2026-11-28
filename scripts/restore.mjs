#!/usr/bin/env node
/**
 * npm run restore -- <backup file> [--skip-chroma]
 * npm run restore -- --latest
 *
 * Stop the app first. Puts a backup made by `npm run backup` (or the daily
 * in-app backup) back in place. What is in data/ now is moved to
 * data/backups/pre-restore-<time>/ rather than deleted. The ChromaDB
 * collections in the backup replace any with the same name.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { backupDir, createChromaClient, defaultDataDir, listBackups, restoreBackup } from "./backup-core.mjs";
import { loadEnv } from "./smoke.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = loadEnv(root);
const args = process.argv.slice(2);
const skipChroma = args.includes("--skip-chroma");
const dataDir = defaultDataDir(root);
const outDir = backupDir(env, dataDir);

let file = args.find((a) => !a.startsWith("--"));
if (args.includes("--latest")) file = listBackups(outDir).at(-1);
if (!file) {
  console.error("Usage: npm run restore -- <backup file> [--skip-chroma]   or   npm run restore -- --latest");
  const available = listBackups(outDir);
  if (available.length) console.error(`Backups in ${outDir}:\n  ${available.map((f) => path.basename(f)).join("\n  ")}`);
  process.exit(1);
}

try {
  const result = await restoreBackup({
    file,
    dataDir,
    outDir,
    chroma: skipChroma ? null : await createChromaClient(env),
  });
  console.log(`Restored data/ from the backup made ${result.manifest.createdAt}.`);
  if (result.movedAside) console.log(`The previous data/ contents are in ${result.movedAside}`);
  if (result.chroma) console.log(`Search index: ${result.chroma.collections} collections, ${result.chroma.records} records restored.`);
  else if (!skipChroma) console.log("Search index: this backup has none, so ChromaDB was left as it is.");
} catch (error) {
  console.error(`Restore failed: ${error?.message ?? error}`);
  process.exit(1);
}
