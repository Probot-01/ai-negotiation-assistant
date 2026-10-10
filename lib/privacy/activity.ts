import fs from "fs";
import path from "path";
import { meetingDataPath } from "@/lib/security/meetingId";

/**
 * data/activity/<meetingId>.json records when a meeting last stored anything, so the retention
 * sweep can tell how old a meeting's search index is (Chroma keeps no timestamps of its own).
 */
export function touchMeetingActivity(meetingId: string, at: Date = new Date()): void {
  try {
    const filePath = meetingDataPath("activity", meetingId);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify({ meetingId, lastActivityAt: at.toISOString() }), "utf8");
  } catch (error) {
    // Never fail a write over bookkeeping; the meeting then ages from its other files.
    console.warn(`[activity] Could not record activity for ${meetingId}:`, error);
  }
}
