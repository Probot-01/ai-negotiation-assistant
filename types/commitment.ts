/**
 * types/commitment.ts
 *
 * A verbal commitment made by either party during the negotiation.
 * Commitments are detected by the Live Monitor Agent and confirmed
 * by the user before being locked into the debrief.
 *
 * Not a direct LLM output — commitments are extracted from LiveInsights
 * of type "commitment" and confirmed by the user via the UI.
 * No Zod schema needed here (not raw LLM JSON).
 */

export interface Commitment {
  /** UUID — stable ID for tracking across debrief and follow-up */
  id: string;
  /**
   * Who made the commitment.
   * "us" = the user's side
   * "them" = the counterparty
   */
  speaker: "us" | "them";
  /**
   * The verbatim or close-paraphrase text of the commitment.
   * e.g. "They agreed to provide a revised proposal by Friday EOD."
   */
  text: string;
  /** ISO timestamp of when this commitment was made in the meeting */
  timestamp: string;
  /**
   * Whether the user has explicitly confirmed this commitment is accurate.
   * Unconfirmed commitments are flagged in the recap for review.
   * Starts as false — set to true when user clicks "Confirm" in the UI.
   */
  confirmed: boolean;
  /**
   * True when the commitment's quote was found in the transcript (and the speaker taken
   * from it). False means the coach's wording could not be matched; check it before relying on it.
   */
  quoteVerified?: boolean;
  /** Voice on their side the quote came from, so the screen can show that person's name. */
  speakerVoice?: string;
}
