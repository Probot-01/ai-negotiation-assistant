/**
 * lib/rehearsal/validate.ts
 *
 * Request validation shared by the rehearsal API routes. Bodies come from the
 * browser, so sizes are capped before anything is sent to Claude.
 */

import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";
import type { StrategyBrief } from "@/types/strategy";
import { isValidMeetingId } from "@/lib/security/meetingId";
import {
  REHEARSAL_DIFFICULTIES,
  type RehearsalDifficulty,
  type RehearsalMessage,
} from "@/types/rehearsal";

export const MAX_TURNS = 80;
export const MAX_TURN_CHARS = 4000;

const SETUP_FIELDS: (keyof MeetingSetup)[] = [
  "userCompany",
  "userName",
  "userRole",
  "userGoal",
  "walkAwayCondition",
  "counterpartyCompany",
  "counterpartyContact",
  "counterpartyRole",
  "meetingTopic",
];

export interface RehearsalRequest {
  /** Used only to attribute Claude usage to the meeting; optional. */
  meetingId: string | null;
  setup: MeetingSetup;
  strategy: StrategyBrief | null;
  research: ResearchSummary | null;
  difficulty: RehearsalDifficulty;
  messages: RehearsalMessage[];
}

/** Returns the parsed request, or an error message for a 400 response. */
export function parseRehearsalRequest(body: unknown): RehearsalRequest | string {
  if (!body || typeof body !== "object") return "Request body must be a JSON object.";
  const b = body as Record<string, unknown>;

  const setup = b.setup as MeetingSetup | undefined;
  if (!setup || typeof setup !== "object") return "Missing meeting setup.";
  for (const field of SETUP_FIELDS) {
    if (typeof setup[field] !== "string") return `Meeting setup is missing "${field}".`;
  }
  if (!Array.isArray(setup.priorities)) return 'Meeting setup is missing "priorities".';

  const difficulty = b.difficulty as RehearsalDifficulty;
  if (!REHEARSAL_DIFFICULTIES.includes(difficulty)) return "Unknown difficulty.";

  if (!Array.isArray(b.messages)) return "messages must be an array.";
  if (b.messages.length > MAX_TURNS) {
    return `This rehearsal is over ${MAX_TURNS} turns. Get feedback or start over.`;
  }
  const messages: RehearsalMessage[] = [];
  for (const m of b.messages as unknown[]) {
    const msg = m as Partial<RehearsalMessage> | null;
    if (!msg || (msg.role !== "user" && msg.role !== "counterparty") || typeof msg.content !== "string") {
      return "Each message needs a role of user or counterparty and text content.";
    }
    const content = msg.content.trim();
    if (!content) return "Messages cannot be empty.";
    if (content.length > MAX_TURN_CHARS) return `Messages are limited to ${MAX_TURN_CHARS} characters.`;
    messages.push({ role: msg.role, content });
  }

  const strategy = b.strategy && typeof b.strategy === "object" ? (b.strategy as StrategyBrief) : null;
  const research =
    b.research && typeof b.research === "object" && Array.isArray((b.research as ResearchSummary).findings)
      ? (b.research as ResearchSummary)
      : null;

  const meetingId = isValidMeetingId(b.meetingId) ? b.meetingId : null;

  return { meetingId, setup, strategy, research, difficulty, messages };
}
