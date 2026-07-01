import Anthropic from "@anthropic-ai/sdk";
import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";
import type { StrategyBrief } from "@/types/strategy";
import { STRATEGY_SYSTEM_PROMPT, STRATEGY_USER_PROMPT } from "@/lib/prompts/strategyAgent";

let _client: Anthropic | null = null;
function getAnthropicClient(): Anthropic {
  if (!_client) {
    _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }
  return _client;
}

const GENERATE_STRATEGY_TOOL: Anthropic.Tool = {
  name: "generate_strategy",
  description: "Generates a structured negotiation strategy brief.",
  input_schema: {
    type: "object",
    properties: {
      situationAnalysis: { type: "string" },
      theirLikelyPosition: { type: "string" },
      theirConstraints: { type: "array", items: { type: "string" } },
      ourLeveragePoints: { type: "array", items: { type: "string" } },
      recommendedStrategy: { type: "string" },
      suggestedQuestions: {
        type: "array",
        items: { type: "string" },
        description: "Exactly 5 open-ended questions ordered by importance",
      },
      redFlags: { type: "array", items: { type: "string" } },
      batnaReminder: { type: "string" }
    },
    required: [
      "situationAnalysis",
      "theirLikelyPosition",
      "theirConstraints",
      "ourLeveragePoints",
      "recommendedStrategy",
      "suggestedQuestions",
      "redFlags",
      "batnaReminder"
    ]
  }
};

export class StrategyAgent {
  async run(setup: MeetingSetup, research: ResearchSummary): Promise<StrategyBrief> {
    const client = getAnthropicClient();

    const userPrompt = STRATEGY_USER_PROMPT
      .replace("{setup}", JSON.stringify(setup, null, 2))
      .replace("{research}", JSON.stringify(research, null, 2));

    const response = await client.messages.create({
      model: "claude-3-5-sonnet-20241022",
      max_tokens: 4096,
      temperature: 0.2, // low temp for strategic accuracy
      system: STRATEGY_SYSTEM_PROMPT,
      messages: [{ role: "user", content: userPrompt }],
      tools: [GENERATE_STRATEGY_TOOL],
      tool_choice: { type: "tool", name: "generate_strategy" }
    });

    const toolUseBlock = response.content.find((block) => block.type === "tool_use");
    if (!toolUseBlock || toolUseBlock.type !== "tool_use") {
      throw new Error("Claude did not return a tool_use block for StrategyAgent.");
    }

    const input = toolUseBlock.input as Record<string, unknown>;

    // Type coercion to ensure it matches StrategyBrief at runtime.
    return {
      situationAnalysis: String(input.situationAnalysis),
      theirLikelyPosition: String(input.theirLikelyPosition),
      theirConstraints: Array.isArray(input.theirConstraints) ? input.theirConstraints.map(String) : [],
      ourLeveragePoints: Array.isArray(input.ourLeveragePoints) ? input.ourLeveragePoints.map(String) : [],
      recommendedStrategy: String(input.recommendedStrategy),
      suggestedQuestions: Array.isArray(input.suggestedQuestions) && input.suggestedQuestions.length >= 5
        ? [
            String(input.suggestedQuestions[0]),
            String(input.suggestedQuestions[1]),
            String(input.suggestedQuestions[2]),
            String(input.suggestedQuestions[3]),
            String(input.suggestedQuestions[4]),
          ]
        : ["?", "?", "?", "?", "?"],
      redFlags: Array.isArray(input.redFlags) ? input.redFlags.map(String) : [],
      batnaReminder: String(input.batnaReminder),
    };
  }
}
