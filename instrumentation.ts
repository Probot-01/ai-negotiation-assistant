/**
 * Runs once when the Next.js server starts. Schedules the meeting-data retention sweep
 * (lib/privacy/retention.ts) and the daily backup (lib/backup/schedule.ts). The Node-only
 * code is imported inside the runtime check so the Edge build never sees it.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Check env first so a misconfigured production server stops before anything is scheduled.
    // Skipped during `next build`, which has no runtime secrets.
    if (process.env.NEXT_PHASE !== "phase-production-build") {
      const { enforceEnvOnStartup } = await import("./lib/env");
      enforceEnvOnStartup();
    }
    const { scheduleRetentionSweep } = await import("./lib/privacy/retentionSchedule");
    scheduleRetentionSweep();
    if (process.env.NEXT_PHASE !== "phase-production-build") {
      const { scheduleDailyBackup } = await import("./lib/backup/schedule");
      scheduleDailyBackup();
    }
  }
}
