/**
 * lib/intel/cadence.ts
 *
 * When the live panel asks for a new deep read on its own. Reads cost a Sonnet call over the
 * whole transcript, so they run every few minutes, and only when enough new talk came in.
 */

const minutes = Number(process.env.NEXT_PUBLIC_DEEP_READ_MINUTES);
/** Minutes between automatic reads; NEXT_PUBLIC_DEEP_READ_MINUTES overrides, 0 turns them off. */
export const AUTO_INTERVAL_MS = (Number.isFinite(minutes) && minutes >= 0 ? minutes : 4) * 60_000;
/** Words before the first automatic read (about two minutes of talk). */
export const FIRST_READ_WORDS = 300;
/** New words needed for each later automatic read. */
export const NEW_WORDS_PER_READ = 250;
/** Fewest words for a read the user asks for (the server's floor). */
export const MANUAL_MIN_WORDS = 40;

export interface CadenceState {
  auto: boolean;
  listening: boolean;
  running: boolean;
  words: number;
  /** Words covered by the last read; 0 before the first. */
  wordsAtLastRead: number;
  /** When the last read started (ms); 0 before the first. */
  lastReadAt: number;
  /** Don't retry before this (after a failure or the server saying "too soon"). */
  holdUntil: number;
  now: number;
  intervalMs?: number;
}

export function shouldAutoRead(s: CadenceState): boolean {
  const interval = s.intervalMs ?? AUTO_INTERVAL_MS;
  if (!s.auto || !s.listening || s.running || interval <= 0 || s.now < s.holdUntil) return false;
  if (s.lastReadAt === 0) return s.words >= FIRST_READ_WORDS;
  return s.now - s.lastReadAt >= interval && s.words - s.wordsAtLastRead >= NEW_WORDS_PER_READ;
}
