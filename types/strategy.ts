/**
 * types/strategy.ts
 *
 * The output of the Strategy Agent — a complete pre-meeting playbook.
 *
 * StrategyBrief IS an LLM output, so it has both a TypeScript interface
 * and a Zod schema. The schema is the last line of defense before this
 * data reaches the UI or drives live agent behavior.
 */

import { z } from "zod";
import { DEAL_TYPES, INFLUENCE_PRINCIPLES, type DealType, type InfluencePrinciple } from "@/lib/prompts/playbook";

// ─── Negotiation plan (from the playbook in lib/prompts/playbook.ts) ─────────

export interface NegotiationPlan {
  /** Shell's situational matrix: how much the stakes and the relationship matter. */
  dealType: DealType;
  /** How to play this deal type, in two or three sentences. */
  styleAdvice: string;
  /** What we will actually do if there is no deal. */
  ourBatna: string;
  /** Best estimate of their alternative, with how sure we are. */
  theirBatna: string;
  /** Where a deal is possible, between both walk-away points, or a plain warning that there may be none. */
  zopa: string;
  /** Interests behind the positions, ours and theirs. */
  interests: { ours: string[]; theirs: string[] };
  /** Standards both sides could accept: benchmarks, market rates, precedent. */
  objectiveCriteria: string[];
  /** Value-creating trades: give something cheap for us that they value, get something we value. */
  tradeOffs: { give: string; get: string; why: string }[];
  /** The opening offer or anchor, with its rationale. */
  openingOffer: string;
  /** Planned concessions in shrinking steps, each with what to ask in return. */
  concessionPlan: string[];
  /** Two or three packages that are equally good for us (multiple equivalent simultaneous offers). */
  packages: string[];
  /** Lines to open with that name their likely negative feelings first. */
  accusationAudit: string[];
  /** Likely objections or "no"s, each with a prepared response. */
  objections: { objection: string; response: string }[];
  /** Persuasion moves that honestly fit this deal. */
  persuasion: { principle: InfluencePrinciple; move: string }[];
}

// ─── TypeScript Interface ─────────────────────────────────────────────────────

export interface StrategyBrief {
  /**
   * 2-3 paragraph synthesis of the negotiation landscape.
   * Covers our position, their position, and the key dynamics at play.
   */
  situationAnalysis: string;

  /**
   * Where the agent predicts the counterparty will open and what their
   * ideal outcome looks like, based on research and public signals.
   */
  theirLikelyPosition: string;

  /**
   * Known or inferred constraints limiting the counterparty's flexibility.
   * e.g. "Q4 budget freeze", "board pressure to close deals fast", "pending merger"
   */
  theirConstraints: string[];

  /**
   * The specific advantages, facts, or circumstances that give us leverage.
   * e.g. "We have a competing offer", "They missed last quarter's target",
   * "Their contract expires in 30 days"
   */
  ourLeveragePoints: string[];

  /**
   * The recommended negotiation approach for this specific session.
   * Should reference the situationAnalysis and leverage points.
   * e.g. "Lead with timeline urgency, not price. Use the competing offer
   * as an anchor only if they refuse to move on implementation timeline."
   */
  recommendedStrategy: string;

  /**
   * Exactly 5 open-ended questions to ask during the meeting.
   * Questions should surface constraints, test positions, and build rapport.
   * Ordered from most to least important.
   */
  suggestedQuestions: [string, string, string, string, string];

  /**
   * Warning signs to watch for that should trigger a strategy pivot.
   * e.g. "If they bring a lawyer unexpectedly",
   * "If they mention a competing vendor by name"
   */
  redFlags: string[];

  /**
   * A specific reminder about our BATNA framed for this negotiation.
   * Should be actionable, not generic.
   * e.g. "If price stays above $85k, activate the Vertex AI alternative
   * we scoped last month — deployment timeline is comparable."
   */
  batnaReminder: string;

  /**
   * The playbook-based plan: BATNA/ZOPA, interests, trades, packages, accusation audit,
   * objections and persuasion. Missing on briefs made before it existed.
   */
  plan?: NegotiationPlan;
}

// ─── Zod Schema (LLM output enforcement) ─────────────────────────────────────

const planText = z.string().trim().min(1);
const planList = z.array(z.string().trim().min(1)).max(8);

export const NegotiationPlanSchema = z.object({
  dealType: z.enum(DEAL_TYPES),
  styleAdvice: planText,
  ourBatna: planText,
  theirBatna: planText,
  zopa: planText,
  interests: z.object({ ours: planList, theirs: planList }),
  objectiveCriteria: planList,
  tradeOffs: z.array(z.object({ give: planText, get: planText, why: z.string() })).max(6),
  openingOffer: planText,
  concessionPlan: planList,
  packages: z.array(z.string().trim().min(1)).max(4),
  accusationAudit: z.array(z.string().trim().min(1)).max(5),
  objections: z.array(z.object({ objection: planText, response: planText })).max(6),
  persuasion: z.array(z.object({ principle: z.enum(INFLUENCE_PRINCIPLES), move: planText })).max(7),
});

export const StrategyBriefSchema = z.object({
  situationAnalysis: z
    .string()
    .min(100, "Situation analysis must be substantive (at least 100 chars)"),

  theirLikelyPosition: z
    .string()
    .min(30, "Position prediction must be specific"),

  theirConstraints: z
    .array(z.string().min(5))
    .min(1, "Must identify at least one counterparty constraint")
    .max(8),

  ourLeveragePoints: z
    .array(z.string().min(5))
    .min(1, "Must identify at least one leverage point")
    .max(8),

  recommendedStrategy: z
    .string()
    .min(80, "Strategy must be substantive and specific"),

  suggestedQuestions: z
    .tuple([z.string(), z.string(), z.string(), z.string(), z.string()])
    .describe("Exactly 5 suggested questions, ordered by importance"),

  redFlags: z
    .array(z.string().min(10))
    .min(1, "Must identify at least one red flag"),

  batnaReminder: z
    .string()
    .min(30, "BATNA reminder must be specific to this session"),

  plan: NegotiationPlanSchema.optional(),
});

export type StrategyBriefOutput = z.infer<typeof StrategyBriefSchema>;
