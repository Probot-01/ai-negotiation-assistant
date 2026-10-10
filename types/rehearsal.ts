/**
 * types/rehearsal.ts
 *
 * Rehearsal mode: practise a negotiation against an AI counterparty that
 * plays the other side, then get coaching on the run.
 */

export type RehearsalDifficulty = "cooperative" | "realistic" | "tough";

export const REHEARSAL_DIFFICULTIES: RehearsalDifficulty[] = ["cooperative", "realistic", "tough"];

export interface RehearsalMessage {
  /** "user" is the person practising; "counterparty" is the AI playing the other side. */
  role: "user" | "counterparty";
  content: string;
}

export interface RehearsalMoment {
  /** Turn number in the transcript, 1-based. */
  turn: number;
  /** What the user said or did at that turn. */
  whatYouSaid: string;
  /** Why it helped or hurt. */
  assessment: string;
  /** A stronger line to use next time. Empty when the moment was a strength. */
  betterLine: string;
}

export interface RehearsalFeedback {
  /** 1 (poor) to 10 (excellent). */
  score: number;
  /** Two or three sentences on how the run went overall. */
  summary: string;
  /** How close the user got to their stated goal. */
  goalProgress: string;
  /** Whether the user held their walk-away point. */
  walkAwayHeld: boolean;
  walkAwayNote: string;
  strengths: RehearsalMoment[];
  improvements: RehearsalMoment[];
  /** Concessions the user made, and whether they got something back. */
  concessions: string[];
  /** Things to try in the next run or the real meeting. */
  nextTime: string[];
}
