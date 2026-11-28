/**
 * types/meeting.ts
 *
 * Core session configuration captured during the /setup phase.
 * Everything the agent pipeline needs to know about WHO is negotiating,
 * WHAT they want, and WHO they are negotiating against.
 */
import { z } from "zod";
import { MAX_NAME_CHARS, MAX_NOTES_CHARS, MAX_TEXT_CHARS } from "@/lib/validation/limits";
import { LANGUAGE_CODES } from "@/lib/audio/languages";

export { MAX_NAME_CHARS, MAX_NOTES_CHARS, MAX_TEXT_CHARS };

const name = () => z.string().max(MAX_NAME_CHARS, `Limited to ${MAX_NAME_CHARS} characters`);
const text = () => z.string().max(MAX_TEXT_CHARS, `Limited to ${MAX_TEXT_CHARS.toLocaleString("en-US")} characters`);

export const MeetingSetupSchema = z.object({
  userCompany: name(),
  userName: name(),
  userRole: name(),
  userGoal: text(),
  walkAwayCondition: text(),
  priorities: z.tuple([text(), text(), text()]),
  counterpartyCompany: name(),
  counterpartyContact: name(),
  counterpartyRole: name(),
  meetingTopic: text(),
  existingNotes: z.string().max(MAX_NOTES_CHARS, `Limited to ${MAX_NOTES_CHARS.toLocaleString("en-US")} characters`).optional(),
  /** Speech-to-text language for the live meeting. Missing on older meetings: the saved default applies. */
  transcriptionLanguage: z.enum(LANGUAGE_CODES).optional()
});

export type MeetingSetup = z.infer<typeof MeetingSetupSchema>;

// ── Our side ──────────────────────────────────────────────────────────────
