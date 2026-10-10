import fs from "fs";
import path from "path";
import { meetingDataPath } from "@/lib/security/meetingId";
import type { ConsentRecord } from "@/lib/privacy/consent";

/** Every consent confirmation for a meeting, oldest first. Stored at data/consent/<meetingId>.json. */
export function readConsentLog(meetingId: string): ConsentRecord[] {
  const filePath = meetingDataPath("consent", meetingId);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Appends a confirmation. A meeting can have several (for example, capture restarted after a pause). */
export function appendConsentRecord(record: ConsentRecord): void {
  const filePath = meetingDataPath("consent", record.meetingId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const log = readConsentLog(record.meetingId);
  log.push(record);
  fs.writeFileSync(filePath, JSON.stringify(log, null, 2), "utf8");
}
