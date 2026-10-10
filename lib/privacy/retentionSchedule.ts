import { getRetentionDays, sweepExpiredMeetings } from "@/lib/privacy/retention";

const SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const FIRST_SWEEP_DELAY_MS = 60 * 1000;

/** Runs the retention sweep once shortly after server start, then every six hours. */
export function scheduleRetentionSweep(): void {
  const days = getRetentionDays();
  if (days === null) {
    console.log("[retention] Automatic deletion is off (MEETING_RETENTION_DAYS=0).");
    return;
  }
  console.log(`[retention] Deleting meetings with no activity for ${days} days.`);

  const sweep = async () => {
    try {
      const result = await sweepExpiredMeetings();
      if (result.deleted.length || result.failed.length || result.searchIndexError) {
        console.log("[retention] Sweep:", JSON.stringify(result));
      }
    } catch (error) {
      console.error("[retention] Sweep failed:", error);
    }
  };

  setTimeout(sweep, FIRST_SWEEP_DELAY_MS).unref?.();
  setInterval(sweep, SWEEP_INTERVAL_MS).unref?.();
}
