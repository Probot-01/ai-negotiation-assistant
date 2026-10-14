/**
 * lib/followups/store.ts
 *
 * Follow-ups from each meeting's recap (what we owe them, what they owe us, and by when), kept
 * at data/followups/<meetingId>.json so they can be ticked off and chased after the meeting.
 * Deleting a meeting's data or its retention period running out removes the file too, and
 * nothing is written for a deleted meeting afterwards (lib/privacy/tombstones.ts).
 */
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { meetingDataPath } from "@/lib/security/meetingId";
import { assertMeetingNotDeleted } from "@/lib/privacy/tombstones";
import type { ActionItem } from "@/types/recap";
import type { FollowUp, FollowUpStatus } from "@/types/followup";

export type { FollowUp, FollowUpStatus };

const SUBDIR = "followups";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const normalise = (task: string) => task.trim().toLowerCase().replace(/\s+/g, " ");
/** The same task for the same side is the same follow-up across recap regenerations. */
const keyOf = (side: FollowUp["side"], task: string) => `${side}:${normalise(task)}`;

export function readFollowUps(meetingId: string): FollowUp[] {
  const filePath = meetingDataPath(SUBDIR, meetingId);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Throws MeetingDeletedError for a deleted meeting, so a late write can't bring it back. */
function writeFollowUps(meetingId: string, items: FollowUp[]): void {
  assertMeetingNotDeleted(meetingId);
  const filePath = meetingDataPath(SUBDIR, meetingId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(items, null, 2), "utf8");
}

/**
 * Merges the recap's action items into a meeting's follow-ups. An item matching an existing
 * follow-up (same side, same task ignoring case and spacing) keeps its id, status and done
 * tick; new items are added; old ones the recap no longer lists are dropped unless done.
 */
export function saveFollowUpsFromRecap(
  meetingId: string,
  meetingName: string,
  actionItems: ActionItem[],
  now: Date = new Date()
): FollowUp[] {
  const existing = readFollowUps(meetingId);
  const previous = new Map(existing.map(f => [keyOf(f.side, f.task), f]));
  const seen = new Set<string>();
  const items: FollowUp[] = [];
  for (const item of actionItems) {
    const task = item.task?.trim();
    const side = item.side === "them" ? "them" : "us";
    if (!task || seen.has(keyOf(side, task))) continue;
    seen.add(keyOf(side, task));
    const prev = previous.get(keyOf(side, task));
    items.push({
      id: prev?.id ?? randomUUID(),
      meetingId,
      meetingName,
      task,
      owner: item.owner?.trim() ?? "",
      side,
      dueDate: item.dueDate && DATE.test(item.dueDate) ? item.dueDate : "",
      status: prev?.status ?? "open",
      createdAt: prev?.createdAt ?? now.toISOString(),
      ...(prev?.doneAt ? { doneAt: prev.doneAt } : {}),
    });
  }
  // Done ones stay even when the new recap no longer mentions them.
  for (const prev of existing) {
    const key = keyOf(prev.side, prev.task);
    if (prev.status === "done" && !seen.has(key)) {
      seen.add(key);
      items.push(prev);
    }
  }
  writeFollowUps(meetingId, items);
  return items;
}

/** Ticks a follow-up off or reopens it. Returns null when there is no such follow-up. */
export function setFollowUpStatus(meetingId: string, id: string, status: FollowUpStatus, now: Date = new Date()): FollowUp | null {
  const items = readFollowUps(meetingId);
  const item = items.find(f => f.id === id);
  if (!item) return null;
  item.status = status;
  if (status === "done") item.doneAt = now.toISOString();
  else delete item.doneAt;
  writeFollowUps(meetingId, items);
  return item;
}

export function findFollowUp(meetingId: string, id: string): FollowUp | null {
  return readFollowUps(meetingId).find(f => f.id === id) ?? null;
}

/** Every meeting's follow-ups: open ones first by due date (undated last), then done ones. */
export function listAllFollowUps(): FollowUp[] {
  const dir = path.resolve(process.cwd(), "data", SUBDIR);
  if (!fs.existsSync(dir)) return [];
  const all = fs
    .readdirSync(dir)
    .filter(f => f.endsWith(".json"))
    .flatMap(f => {
      try {
        return readFollowUps(f.slice(0, -".json".length));
      } catch {
        return []; // a stray file with an invalid name
      }
    });
  const rank = (f: FollowUp) => (f.status === "done" ? 2 : f.dueDate ? 0 : 1);
  return all.sort((a, b) => rank(a) - rank(b) || a.dueDate.localeCompare(b.dueDate) || a.createdAt.localeCompare(b.createdAt));
}
