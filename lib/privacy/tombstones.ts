/**
 * lib/privacy/tombstones.ts
 *
 * Meetings whose data was deleted, so a Claude call or ingest still in flight when the delete
 * ran can't write the meeting back (usage totals, follow-ups, the saved recap, the search index).
 * Kept in memory and in data/deleted.json so a restart keeps them. Meeting ids are never reused,
 * so refusing writes for a deleted id is always safe; entries expire after TOMBSTONE_TTL_MS,
 * long past any request that could still be running.
 */
import fs from "fs";
import path from "path";

export const TOMBSTONE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TOMBSTONES = 10_000;

/** Thrown by stores asked to write for a meeting whose data was deleted. */
export class MeetingDeletedError extends Error {
  constructor(public readonly meetingId: string) {
    super(`Meeting ${meetingId} was deleted; not writing its data again.`);
    this.name = "MeetingDeletedError";
  }
}

const tombstoneFile = () => path.resolve(process.cwd(), "data", "deleted.json");

/** meetingId -> when it was deleted (ms). Loaded from disk on first use. */
let deleted: Map<string, number> | null = null;

function load(): Map<string, number> {
  if (deleted) return deleted;
  deleted = new Map();
  try {
    const file = tombstoneFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (parsed && typeof parsed === "object") {
        for (const [id, at] of Object.entries(parsed)) {
          if (typeof at === "number") deleted.set(id, at);
        }
      }
    }
  } catch (error) {
    console.warn("[tombstones] Could not read data/deleted.json:", error);
  }
  return deleted;
}

function prune(map: Map<string, number>, now: number): void {
  for (const [id, at] of Array.from(map)) {
    if (now - at > TOMBSTONE_TTL_MS) map.delete(id);
  }
  // Oldest first (insertion order), so the cap drops the oldest.
  while (map.size > MAX_TOMBSTONES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/** Records that a meeting's data is being deleted. Called before anything is removed. */
export function markMeetingDeleted(meetingId: string, now: Date = new Date()): void {
  const map = load();
  map.delete(meetingId);
  map.set(meetingId, now.getTime());
  prune(map, now.getTime());
  try {
    const file = tombstoneFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(map)), "utf8");
    fs.renameSync(tmp, file);
  } catch (error) {
    // The in-memory entry still guards this process.
    console.warn("[tombstones] Could not save data/deleted.json:", error);
  }
}

export function isMeetingDeleted(meetingId: string, now: Date = new Date()): boolean {
  const at = load().get(meetingId);
  return at !== undefined && now.getTime() - at <= TOMBSTONE_TTL_MS;
}

/** Throws MeetingDeletedError for a deleted meeting. */
export function assertMeetingNotDeleted(meetingId: string): void {
  if (isMeetingDeleted(meetingId)) throw new MeetingDeletedError(meetingId);
}

/** Forgets the in-memory copy so the next check rereads data/ (tests). */
export function resetTombstoneCache(): void {
  deleted = null;
}
