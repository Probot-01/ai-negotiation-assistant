import fs from "fs";
import path from "path";
import { listMeetingCollectionIds } from "@/lib/db/vectorStore";
import { isValidMeetingId } from "@/lib/security/meetingId";
import { touchMeetingActivity } from "@/lib/privacy/activity";
import { MEETING_DATA_SUBDIRS, deleteMeetingData } from "@/lib/privacy/deleteMeetingData";

/** Meetings with no activity for this many days are deleted. Override with MEETING_RETENTION_DAYS; 0 turns it off. */
export const DEFAULT_RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Retention in days, or null when automatic deletion is off. */
export function getRetentionDays(): number | null {
  const raw = process.env.MEETING_RETENTION_DAYS?.trim();
  if (!raw) return DEFAULT_RETENTION_DAYS;
  if (/^(0|off|false|never)$/i.test(raw)) return null;
  const days = Number(raw);
  if (!Number.isFinite(days) || days <= 0) {
    console.warn(`[retention] Ignoring invalid MEETING_RETENTION_DAYS=${raw}; using ${DEFAULT_RETENTION_DAYS}.`);
    return DEFAULT_RETENTION_DAYS;
  }
  return days;
}

const dataDir = () => path.resolve(process.cwd(), "data");

/** Newest modification time of any file stored for each meeting under data/. */
function lastActivityFromFiles(): Map<string, number> {
  const latest = new Map<string, number>();
  for (const subdir of MEETING_DATA_SUBDIRS) {
    const dir = path.join(dataDir(), subdir);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith(".json")) continue;
      const id = file.slice(0, -".json".length);
      if (!isValidMeetingId(id)) continue;
      const mtime = fs.statSync(path.join(dir, file)).mtimeMs;
      latest.set(id, Math.max(latest.get(id) ?? 0, mtime));
    }
  }
  return latest;
}

export interface SweepResult {
  retentionDays: number | null;
  deleted: string[];
  /** Meetings that are past the limit but could not be deleted; the next sweep retries them. */
  failed: { meetingId: string; error: string }[];
  /** Set when Chroma couldn't be listed; meetings that exist only in Chroma were not checked. */
  searchIndexError?: string;
}

/**
 * Deletes every meeting whose last activity is older than the retention limit.
 * A meeting found only in Chroma (indexed before activity was tracked) starts its clock now.
 */
export async function sweepExpiredMeetings(now: Date = new Date()): Promise<SweepResult> {
  const retentionDays = getRetentionDays();
  const result: SweepResult = { retentionDays, deleted: [], failed: [] };
  if (retentionDays === null) return result;

  const lastActivity = lastActivityFromFiles();

  try {
    for (const id of await listMeetingCollectionIds()) {
      if (isValidMeetingId(id) && !lastActivity.has(id)) {
        touchMeetingActivity(id, now);
        lastActivity.set(id, now.getTime());
      }
    }
  } catch (error) {
    result.searchIndexError = error instanceof Error ? error.message : String(error);
  }

  const cutoff = now.getTime() - retentionDays * DAY_MS;
  for (const [meetingId, at] of Array.from(lastActivity)) {
    if (at >= cutoff) continue;
    try {
      await deleteMeetingData(meetingId);
      result.deleted.push(meetingId);
    } catch (error) {
      result.failed.push({ meetingId, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}
