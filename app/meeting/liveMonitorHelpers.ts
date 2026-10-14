/**
 * app/meeting/liveMonitorHelpers.ts
 *
 * Pure pieces of the live panel's logic, kept apart so they can be unit tested.
 */
import type { LiveInsight } from "@/types/insight";
import { sideOf, voiceKeyOf } from "@/lib/context/speakers";

/** A final transcript segment waiting to go to /api/analyze, labeled when it is sent. */
export interface QueuedSegment {
  speakerId: number;
  voice?: number;
  text: string;
}

export interface OutgoingSegment {
  speaker: "us" | "them";
  text: string;
  /** Which voice on their side, so a name given later applies to it. */
  voice?: string;
}

/**
 * Labels a queued segment with the current "Speaker 0 is" mapping. Done at send time, so a
 * mapping changed while segments wait in the queue applies to them too.
 */
export function toOutgoing(seg: QueuedSegment, speaker0Is: "me" | "them"): OutgoingSegment {
  return sideOf(seg.speakerId, speaker0Is) === "them"
    ? { speaker: "them", text: seg.text, voice: voiceKeyOf(seg) }
    : { speaker: "us", text: seg.text };
}

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean);

/**
 * After a 409 the plan is resent with the transcript (resume.turns), which usually already ends
 * with the queued segments: they reached the screen before they were sent. Returns the segments
 * the resume doesn't cover, so the new server session doesn't store them twice. Compared word by
 * word because the screen joins one speaker's consecutive segments into a single line.
 */
export function segmentsNotInResume<T extends { text: string }>(segments: T[], turns: { text: string }[]): T[] {
  const tail = turns.flatMap(t => words(t.text));
  for (let k = segments.length; k > 0; k--) {
    const covered = segments.slice(0, k).flatMap(s => words(s.text));
    if (covered.length > tail.length) continue;
    const offset = tail.length - covered.length;
    if (covered.every((w, i) => tail[offset + i] === w)) return segments.slice(k);
  }
  return segments;
}

/**
 * Splits the shown tips by tier: interrupt tips go in the banner, pause tips in the coaching
 * panel, query tips in its quiet "Ask them" list. Commitments go to the Commitment Log instead.
 */
export function tipsByTier<T extends LiveInsight & { faded?: boolean }>(insights: T[]) {
  const live = insights.filter(i => !i.faded);
  return {
    interrupt: live.filter(i => i.tier === "interrupt" && i.type !== "commitment"),
    pause: live.filter(i => i.tier === "pause"),
    query: live.filter(i => i.tier === "query" && i.type !== "commitment"),
  };
}
