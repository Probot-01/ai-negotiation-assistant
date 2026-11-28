/**
 * lib/rehearsal/validate.ts
 *
 * Request validation shared by the rehearsal API routes. Bodies come from the
 * browser, so sizes are capped before anything is sent to Claude.
 */

import { z } from "zod";
import { MeetingSetupSchema, type MeetingSetup } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";
import { NegotiationPlanSchema, type StrategyBrief } from "@/types/strategy";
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

/** Caps on the brief and research echoed back by the browser; they only feed prompts. */
const MAX_BRIEF_TEXT = 6000;
const MAX_LIST_ITEMS = 20;
const MAX_LIST_ITEM = 1000;
const MAX_FINDINGS = 30;
const MAX_CLAIM = 2000;

const briefText = z.string().max(MAX_BRIEF_TEXT).optional();
const briefList = z.array(z.string().max(MAX_LIST_ITEM)).max(MAX_LIST_ITEMS).optional();

/**
 * Every field is optional (the prompts fall back when one is missing), but a field
 * that is present must have the right type and size. Unknown fields are stripped.
 */
const RehearsalStrategySchema = z.object({
  situationAnalysis: briefText,
  theirLikelyPosition: briefText,
  theirConstraints: briefList,
  ourLeveragePoints: briefList,
  recommendedStrategy: briefText,
  suggestedQuestions: briefList,
  redFlags: briefList,
  batnaReminder: briefText,
  // Only the coach's feedback reads it; a malformed plan is dropped rather than rejected.
  plan: NegotiationPlanSchema.optional().catch(undefined),
});

/** Only the findings' claims reach the prompts; everything else is dropped. */
const RehearsalResearchSchema = z.object({
  findings: z.array(z.object({ claim: z.string().max(MAX_CLAIM) })).max(MAX_FINDINGS),
});

function describeIssue(prefix: string, error: z.ZodError): string {
  const issue = error.issues[0];
  const path = issue?.path.map(String).join(".");
  return `${prefix}${path ? ` "${path}"` : ""} is invalid: ${issue?.message ?? "unexpected shape"}.`;
}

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
  const setupCheck = MeetingSetupSchema.safeParse(setup);
  if (!setupCheck.success) return describeIssue("Meeting setup field", setupCheck.error);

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

  let strategy: StrategyBrief | null = null;
  if (b.strategy !== undefined && b.strategy !== null) {
    const strategyCheck = RehearsalStrategySchema.safeParse(b.strategy);
    if (!strategyCheck.success) return describeIssue("Strategy brief field", strategyCheck.error);
    // A failed brief carries "[ERROR: ...]" placeholders; the persona is better off without it.
    const failed = strategyCheck.data.situationAnalysis?.includes("[ERROR:");
    // Missing fields stay undefined; the prompt builders handle that.
    strategy = failed ? null : (strategyCheck.data as StrategyBrief);
  }

  let research: ResearchSummary | null = null;
  if (b.research !== undefined && b.research !== null) {
    const researchCheck = RehearsalResearchSchema.safeParse(b.research);
    if (!researchCheck.success) return describeIssue("Research field", researchCheck.error);
    research = {
      sources: [],
      findings: researchCheck.data.findings.map((f) => ({ claim: f.claim, supportingSourceIds: [], confidence: "medium" as const })),
      entitiesFound: [],
      gaps: [],
    };
  }

  const meetingId = isValidMeetingId(b.meetingId) ? b.meetingId : null;

  return { meetingId, setup: setupCheck.data, strategy, research, difficulty, messages };
}
