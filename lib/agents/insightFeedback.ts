/**
 * lib/agents/insightFeedback.ts
 *
 * Thumbs up or down on live coaching tips. Stored per meeting at data/feedback/<meetingId>.json
 * (labels for judging which tips help), and fed back into the live coach while the meeting runs.
 */
import fs from "fs";
import path from "path";
import { meetingDataPath } from "@/lib/security/meetingId";
import { liveSessions } from "@/lib/agents/liveSessionStore";

export type Vote = "up" | "down";

export interface InsightFeedback {
  insightId: string;
  /** The tip as shown, so the label still means something without the transcript. */
  text: string;
  type: string;
  vote: Vote;
  at: string;
}

export function readInsightFeedback(meetingId: string): InsightFeedback[] {
  const filePath = meetingDataPath("feedback", meetingId);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Records a vote, replacing an earlier vote on the same tip. vote null removes it. */
export function recordInsightFeedback(
  meetingId: string,
  entry: Omit<InsightFeedback, "vote" | "at"> & { vote: Vote | null }
): InsightFeedback[] {
  const filePath = meetingDataPath("feedback", meetingId);
  const all = readInsightFeedback(meetingId).filter(f => f.insightId !== entry.insightId);
  if (entry.vote) all.push({ ...entry, vote: entry.vote, at: new Date().toISOString() });
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(all, null, 2), "utf8");

  const session = liveSessions.get(meetingId);
  if (session) session.feedback = all.map(f => ({ text: f.text, vote: f.vote }));
  return all;
}
