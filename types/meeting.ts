/**
 * types/meeting.ts
 *
 * Core session configuration captured during the /setup phase.
 * Everything the agent pipeline needs to know about WHO is negotiating,
 * WHAT they want, and WHO they are negotiating against.
 *
 * No Zod schema here — MeetingSetup is a user-supplied form payload
 * validated at the UI layer, not an LLM output.
 */

export interface MeetingSetup {
  // ── Our side ──────────────────────────────────────────────────────────────
  /** Full legal name of the user's company */
  userCompany: string;
  /** Display name of the person running the negotiation */
  userName: string;
  /** Job title / role of the user */
  userRole: string;
  /**
   * The primary goal for this session in plain English.
   * e.g. "Reduce SaaS contract cost by 20% and lock in a 2-year term."
   */
  userGoal: string;
  /**
   * The condition under which the user should walk away from the deal.
   * This is used to set hard red lines in the strategy agent.
   * e.g. "Price above $80k/year or fewer than 500 seats."
   */
  walkAwayCondition: string;
  /**
   * Exactly 3 ranked priorities for this negotiation.
   * Index 0 = most important, index 2 = least important (but still relevant).
   * e.g. ["Price", "Implementation timeline", "SLA guarantees"]
   */
  priorities: [string, string, string];

  // ── Their side ────────────────────────────────────────────────────────────
  /** Full name of the counterparty's company */
  counterpartyCompany: string;
  /** Name of the person(s) on the other side of the table */
  counterpartyContact: string;
  /** Job title / role of the counterparty contact */
  counterpartyRole: string;

  // ── Session context ───────────────────────────────────────────────────────
  /**
   * A short description of what this meeting is about.
   * e.g. "Renewal negotiation for enterprise data platform contract."
   */
  meetingTopic: string;
  /**
   * Free-form notes the user wants the AI to know before the meeting starts.
   * e.g. previous deal history, relationship context, known constraints.
   */
  existingNotes?: string;
}
