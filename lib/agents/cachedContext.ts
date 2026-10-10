import type Anthropic from "@anthropic-ai/sdk";
import type { StrategyBrief } from "@/types/strategy";
import type { ResearchSummary } from "@/types/research";
import type { MeetingSetup } from "@/types/meeting";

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

  const roleText = `You are a real-time negotiation analyst. Your job is to monitor a live transcript and provide instantaneous, actionable advice based on the established strategy and research context provided.`;

  return [
    { type: "text", text: roleText },
    {
      type: "text",
      text: `MEETING CONTEXT:\n${contextText}`,
      cache_control: { type: "ephemeral" },
    },
  ];
}
