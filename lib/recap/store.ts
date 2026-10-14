/**
 * lib/recap/store.ts
 *
 * Each meeting's generated recap, kept at data/recaps/<meetingId>.json so reopening or
 * refreshing the recap page shows it again instead of paying for a new one. Deleting a
 * meeting's data or its retention period running out removes the file too, and nothing is
 * written for a deleted meeting afterwards (lib/privacy/tombstones.ts).
 */
import fs from "fs";
import path from "path";
import { meetingDataPath } from "@/lib/security/meetingId";
import { assertMeetingNotDeleted } from "@/lib/privacy/tombstones";
import type { MeetingRecap } from "@/types/recap";

const SUBDIR = "recaps";

export interface SavedRecap {
  recap: MeetingRecap;
  generatedAt: string;
}

/** The saved recap, or null when none was saved (or the file is unreadable). */
export function readRecap(meetingId: string): SavedRecap | null {
  const filePath = meetingDataPath(SUBDIR, meetingId);
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && parsed.recap && typeof parsed.recap === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Saves the recap, replacing any earlier one. Follow-ups are left out: they change as they are
 * ticked off, so they are read from the follow-up store when the recap is loaded.
 * Throws MeetingDeletedError for a deleted meeting.
 */
export function saveRecap(meetingId: string, recap: MeetingRecap, now: Date = new Date()): SavedRecap {
  assertMeetingNotDeleted(meetingId);
  const filePath = meetingDataPath(SUBDIR, meetingId);
  const rest: MeetingRecap = { ...recap };
  delete rest.followUps;
  delete rest.generatedAt;
  const saved: SavedRecap = { recap: rest, generatedAt: now.toISOString() };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  // Write then rename, so a crash mid-write never leaves a half-written file.
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(saved, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
  return saved;
}
