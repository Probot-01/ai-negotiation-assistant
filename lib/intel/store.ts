/**
 * lib/intel/store.ts
 *
 * Each meeting's latest live deep read and its final (post-meeting) one, kept at
 * data/intel/<meetingId>.json. The live one brings the panel back after a reload; the final
 * one is what later meetings with the same counterparty build on. Deleting a meeting's data
 * or its retention running out removes the file (MEETING_DATA_SUBDIRS).
 */
import fs from "fs";
import path from "path";
import { meetingDataPath } from "@/lib/security/meetingId";
import { assertMeetingNotDeleted } from "@/lib/privacy/tombstones";
import type { IntelReport, SavedIntel } from "@/types/intel";

export const INTEL_SUBDIR = "intel";

export function readIntel(meetingId: string): SavedIntel | null {
  const filePath = meetingDataPath(INTEL_SUBDIR, meetingId);
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" ? (parsed as SavedIntel) : null;
  } catch {
    return null;
  }
}

/** Stores the report in its slot (live or final), keeping the other. Throws MeetingDeletedError for a deleted meeting. */
export function saveIntel(meetingId: string, report: IntelReport): SavedIntel {
  assertMeetingNotDeleted(meetingId);
  const filePath = meetingDataPath(INTEL_SUBDIR, meetingId);
  const saved: SavedIntel = { ...(readIntel(meetingId) ?? {}), [report.mode]: report };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(saved, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
  return saved;
}
