/**
 * app/meeting/liveMonitorHelpers.ts
 *
 * Pure pieces of the live panel's logic, kept apart so they can be unit tested.
 */
import type { LiveInsight } from "@/types/insight";
import type { TranscriptSegment } from "@/lib/context/liveSnapshot";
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

const randomId = () => Math.random().toString(36).substring(7);

/**
 * Adds a final line to the transcript. A line from the same speaker and voice as the last one
 * is joined onto it, so the screen shows turns rather than fragments.
 */
export function appendFinal(
  transcript: TranscriptSegment[],
  text: string,
  speakerId: number,
  voice: number,
  makeId: () => string = randomId
): TranscriptSegment[] {
  const trimmed = text.trim();
  if (!trimmed) return transcript;
  const last = transcript[transcript.length - 1];
  if (last && last.speakerId === speakerId && (last.voice ?? last.speakerId) === voice) {
    return [...transcript.slice(0, -1), { ...last, text: last.text + " " + trimmed }];
  }
  return [...transcript, { id: makeId(), speakerId, voice, text: trimmed, isFinal: true }];
}

/**
 * Words still being spoken (not final yet) turned into final lines, for saving when the page
 * goes away, so a reload mid-sentence keeps them. Returns the new transcript and the lines to
 * queue for the live coach.
 */
export function withInterimAsFinal(
  transcript: TranscriptSegment[],
  interim: Record<number, { text: string; voice: number }>,
  makeId: () => string = randomId
): { transcript: TranscriptSegment[]; added: QueuedSegment[] } {
  let out = transcript;
  const added: QueuedSegment[] = [];
  for (const [speaker, { text, voice }] of Object.entries(interim)) {
    if (!text.trim()) continue;
    out = appendFinal(out, text, Number(speaker), voice, makeId);
    added.push({ speakerId: Number(speaker), voice, text: text.trim() });
  }
  return { transcript: out, added };
}
