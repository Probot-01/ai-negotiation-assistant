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
}

// ─── Zod Schema (LLM output enforcement) ─────────────────────────────────────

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
});

export type StrategyBriefOutput = z.infer<typeof StrategyBriefSchema>;
