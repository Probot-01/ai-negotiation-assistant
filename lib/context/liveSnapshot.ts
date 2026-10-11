/**
 * Saves the live meeting screen to localStorage as it changes, so a page refresh or an
 * accidentally closed tab mid-meeting doesn't lose the transcript, insights or deal sheet.
 * Only the current meeting is kept; older snapshots are removed when a new one is saved.
 */
import type { LiveInsight } from "@/types/insight";
import type { Commitment } from "@/types/commitment";
import type { Concession, DealTerm, PersonRead, WalkAwayStatus } from "@/types/agents";
import type { SpeakerNames } from "./speakers";

export interface TranscriptSegment {
  id: string;
  speakerId: number;
  /** Diarized voice within the channel; tells apart several people on their side. */
  voice?: number;
  text: string;
  isFinal: boolean;
}

export interface LiveSnapshot {
  speaker0Is: "me" | "them";
  speakerNames: SpeakerNames;
  transcript: TranscriptSegment[];
  insights: (LiveInsight & { faded?: boolean })[];
  commitments: Commitment[];
  dealSheet: DealTerm[];
  walkAway: WalkAwayStatus | null;
  concessions: Concession[];
  /** The coach's read of each named person on their side. */
  people: PersonRead[];
}

const KEY_PREFIX = "negoiq-live:";

export function loadLiveSnapshot(meetingId: string): LiveSnapshot | null {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + meetingId);
    if (!raw) return null;
    const snap = JSON.parse(raw) as Partial<LiveSnapshot>;
    if (!Array.isArray(snap.transcript)) return null;
    return {
      speaker0Is: snap.speaker0Is === "them" ? "them" : "me",
      speakerNames: snap.speakerNames && typeof snap.speakerNames === "object" ? snap.speakerNames : {},
      transcript: snap.transcript,
      insights: Array.isArray(snap.insights) ? snap.insights : [],
      commitments: Array.isArray(snap.commitments) ? snap.commitments : [],
      dealSheet: Array.isArray(snap.dealSheet) ? snap.dealSheet : [],
      walkAway: snap.walkAway ?? null,
      concessions: Array.isArray(snap.concessions) ? snap.concessions : [],
      people: Array.isArray(snap.people) ? snap.people : [],
    };
  } catch {
    return null;
  }
}

/** Removes every saved live screen from this browser (new meeting started, or data deleted). */
export function clearLiveSnapshots(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(KEY_PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    /* storage blocked: nothing saved */
  }
}

export function saveLiveSnapshot(meetingId: string, snap: LiveSnapshot): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(KEY_PREFIX) && key !== KEY_PREFIX + meetingId) localStorage.removeItem(key);
    }
    localStorage.setItem(KEY_PREFIX + meetingId, JSON.stringify(snap));
  } catch (err) {
    // Storage full or blocked: the meeting still works, it just won't survive a refresh.
    console.warn("[LiveSnapshot] Could not save:", err);
  }
}
