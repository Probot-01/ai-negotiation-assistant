/**
 * lib/followups/store.ts
 *
 * Follow-ups from each meeting's recap (what we owe them, what they owe us, and by when), kept
 * at data/followups/<meetingId>.json so they can be ticked off and chased after the meeting.
 * Deleting a meeting's data or its retention period running out removes the file too.
 */
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { meetingDataPath } from "@/lib/security/meetingId";
import type { ActionItem } from "@/types/recap";
import type { FollowUp, FollowUpStatus } from "@/types/followup";

export type { FollowUp, FollowUpStatus };

const SUBDIR = "followups";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const keyOf = (task: string) => task.trim().toLowerCase().replace(/\s+/g, " ");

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

function writeFollowUps(meetingId: string, items: FollowUp[]): void {
  const filePath = meetingDataPath(SUBDIR, meetingId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(items, null, 2), "utf8");
}

/**
 * Replaces a meeting's follow-ups with the recap's action items. Regenerating a recap keeps
 * the id and done tick of any task that is still there.
 */
export function saveFollowUpsFromRecap(
  meetingId: string,
  meetingName: string,
  actionItems: ActionItem[],
  now: Date = new Date()
): FollowUp[] {
  const previous = new Map(readFollowUps(meetingId).map(f => [keyOf(f.task), f]));
  const seen = new Set<string>();
  const items: FollowUp[] = [];
  for (const item of actionItems) {
    const task = item.task?.trim();
    if (!task || seen.has(keyOf(task))) continue;
    seen.add(keyOf(task));
    const prev = previous.get(keyOf(task));
    items.push({
      id: prev?.id ?? randomUUID(),
      meetingId,
      meetingName,
      task,
      owner: item.owner?.trim() ?? "",
      side: item.side === "them" ? "them" : "us",
      dueDate: item.dueDate && DATE.test(item.dueDate) ? item.dueDate : "",
      status: prev?.status ?? "open",
      createdAt: prev?.createdAt ?? now.toISOString(),
      ...(prev?.doneAt ? { doneAt: prev.doneAt } : {}),
    });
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
