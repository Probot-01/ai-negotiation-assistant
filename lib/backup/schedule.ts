/**
 * lib/backup/schedule.ts
 *
 * Daily backup of data/ and the ChromaDB collections while the server runs
 * (scripts/backup-core.mjs does the work). It checks every hour whether the
 * newest backup is a day old, so frequent restarts and redeploys don't push
 * the next backup back. BACKUP_KEEP=0 turns it off.
 */

import {
  backupDir,
  backupKeep,
  createBackup,
  createChromaClient,
  defaultDataDir,
  latestBackupTime,
} from "@/scripts/backup-core.mjs";
import { logger } from "@/lib/observability/logger";

export const BACKUP_EVERY_MS = 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 60 * 60 * 1000;
const FIRST_CHECK_DELAY_MS = 5 * 60 * 1000;

/** True when there is no backup yet or the newest one is at least a day old. */
export function backupIsDue(latestMs: number | null, now = Date.now()): boolean {
  return latestMs === null || now - latestMs >= BACKUP_EVERY_MS;
}

/** Makes a backup if one is due. Never throws; problems are logged. */
export async function runDueBackup(
  env: Record<string, string | undefined> = process.env,
  now = Date.now()
): Promise<"skipped" | "done" | "failed"> {
  const dataDir = defaultDataDir();
  const outDir = backupDir(env, dataDir);
  if (!backupIsDue(latestBackupTime(outDir), now)) return "skipped";
  try {
    const result = await createBackup({
      dataDir,
      outDir,
      keep: backupKeep(env),
      chroma: await createChromaClient(env),
      now: new Date(now),
    });
    logger.info("backup.done", { file: result.file, bytes: result.bytes, chroma: result.manifest.chroma, pruned: result.pruned.length });
    if (result.chromaError) logger.warn("backup.chroma_skipped", { error: result.chromaError });
    return "done";
  } catch (error) {
    logger.error("backup.failed", { error });
    return "failed";
  }
}

let scheduled = false;

export function scheduleDailyBackup(env: Record<string, string | undefined> = process.env): void {
  if (scheduled) return;
  const keep = backupKeep(env);
  if (keep === 0) {
    logger.info("backup.off", { reason: "BACKUP_KEEP=0" });
    return;
  }
  scheduled = true;
  logger.info("backup.scheduled", { dir: backupDir(env, defaultDataDir()), keep });
  let running = false;
  const check = async () => {
    if (running) return;
    running = true;
    try {
      await runDueBackup(env);
    } finally {
      running = false;
    }
  };
  setTimeout(check, FIRST_CHECK_DELAY_MS).unref?.();
  setInterval(check, CHECK_EVERY_MS).unref?.();
}
