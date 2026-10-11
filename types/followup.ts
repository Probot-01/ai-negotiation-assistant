/**
 * types/followup.ts
 *
 * One thing someone agreed to do after a meeting, tracked until it is done.
 * Built from the recap's action items (lib/followups/store.ts); not raw LLM output.
 */

export type FollowUpStatus = "open" | "done";

export interface FollowUp {
  id: string;
  meetingId: string;
  /** e.g. "Annual renewal with Acme Corp", to tell meetings apart in one list. */
  meetingName: string;
  task: string;
  /** Who does it, as the recap named them. */
  owner: string;
  /** "us": our side owes it. "them": the other side does, so it may need chasing. */
  side: "us" | "them";
  /** YYYY-MM-DD, or "" when the meeting set no date. */
  dueDate: string;
  status: FollowUpStatus;
  createdAt: string;
  doneAt?: string;
}
