/**
 * types/meeting.ts
 *
 * Core session configuration captured during the /setup phase.
 * Everything the agent pipeline needs to know about WHO is negotiating,
 * WHAT they want, and WHO they are negotiating against.
 */
import { z } from "zod";

export const MeetingSetupSchema = z.object({
  userCompany: z.string(),
  userName: z.string(),
  userRole: z.string(),
  userGoal: z.string(),
  walkAwayCondition: z.string(),
  priorities: z.tuple([z.string(), z.string(), z.string()]),
  counterpartyCompany: z.string(),
  counterpartyContact: z.string(),
  counterpartyRole: z.string(),
  meetingTopic: z.string(),
  existingNotes: z.string().optional()
});

export type MeetingSetup = z.infer<typeof MeetingSetupSchema>;

// ── Our side ──────────────────────────────────────────────────────────────
