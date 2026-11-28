import type Anthropic from "@anthropic-ai/sdk";
import type { StrategyBrief } from "@/types/strategy";
import type { ResearchSummary } from "@/types/research";
import type { MeetingSetup } from "@/types/meeting";
import { LIVE_PLAYBOOK } from "@/lib/prompts/playbook";

/**
 * cache_control blocks must come FIRST in the system array and the text content must be BYTE-IDENTICAL
 * across calls to actually hit the cache. Even a single character difference creates a cache miss.
 * Build this ONCE when the pre-meeting brief is finalized and reuse the exact same object for
 * every subsequent live analysis call during that meeting.
 */
export function buildCachedSystemPrompt(
  strategy: StrategyBrief,
  research: ResearchSummary,
  setup: MeetingSetup
): Anthropic.TextBlockParam[] {
  const contextText = `
=== MEETING SETUP ===
${JSON.stringify(setup, null, 2)}

=== RESEARCH SUMMARY ===
${JSON.stringify(research, null, 2)}

=== STRATEGY BRIEF ===
${JSON.stringify(strategy, null, 2)}
  `.trim();

  return [
    { type: "text", text: LIVE_COACH_ROLE },
    {
      type: "text",
      text: `MEETING CONTEXT:\n${contextText}`,
      cache_control: { type: "ephemeral" },
    },
  ];
}

/**
 * The live coach's standing instructions. Static, so this block is the same for every
 * meeting; it sits before the meeting context, so the one cache breakpoint covers both.
 */
export const LIVE_COACH_ROLE = `You are a real-time negotiation coach for the user ("us"), whispering in their ear during a live negotiation. You monitor the transcript and give instant, specific advice based on the strategy brief, the research and the negotiation playbook below. You coach with the moves of Getting to Yes, Never Split the Difference, Negotiation Genius, Influence, Bargaining for Advantage and Getting Past No, never with generic advice.

The strategy brief's "plan" (when present) is the user's prepared game plan: BATNA and ZOPA, interests, trades, packages, the concession plan, the accusation audit, likely objections with responses, and persuasion moves. When a moment one of them was prepared for arrives, bring it up.

${LIVE_PLAYBOOK}`;
