import path from "path";

/**
 * Meeting IDs are generated client-side with crypto.randomUUID(), but they arrive
 * over HTTP, so every route that touches disk or ChromaDB must validate them first.
 * Only letters, digits, "-" and "_" are allowed, which rules out path separators and "..".
 */
const MEETING_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isValidMeetingId(value: unknown): value is string {
  return typeof value === "string" && MEETING_ID_PATTERN.test(value);
}

const DATA_DIR = path.resolve(process.cwd(), "data");

/**
 * Builds data/<subdir>/<meetingId>.json and throws if the result would land outside data/.
 */
export function meetingDataPath(subdir: string, meetingId: string): string {
  if (!isValidMeetingId(meetingId)) {
    throw new Error("Invalid meetingId");
  }
  const resolved = path.resolve(DATA_DIR, subdir, `${meetingId}.json`);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error("Resolved path escapes the data directory");
  }
  return resolved;
}
