// [ANTHROPIC - RESTORE LATER]
// import Anthropic from "@anthropic-ai/sdk";
// let _client: Anthropic | null = null;
// function getAnthropicClient(): Anthropic {
//   if (!_client) {
//     _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
//   }
//   return _client;
// }

// [GROQ - TEMPORARY]
import groq, { groqWithRetry } from '@/lib/groqClient'

import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";
import type { StrategyBrief } from "@/types/strategy";
import { STRATEGY_SYSTEM_PROMPT, STRATEGY_USER_PROMPT } from "@/lib/prompts/strategyAgent";

// [ANTHROPIC - RESTORE LATER]
// const GENERATE_STRATEGY_TOOL: Anthropic.Tool = {
//   name: "generate_strategy",
//   description: "Generates a structured negotiation strategy brief.",
//   input_schema: {
//     type: "object",
//     properties: {
//       situationAnalysis: { type: "string" },
//       theirLikelyPosition: { type: "string" },
//       theirConstraints: { type: "array", items: { type: "string" } },
//       ourLeveragePoints: { type: "array", items: { type: "string" } },
//       recommendedStrategy: { type: "string" },
//       suggestedQuestions: {
//         type: "array",
//         items: { type: "string" },
//         description: "Exactly 5 open-ended questions ordered by importance",
//       },
//       redFlags: { type: "array", items: { type: "string" } },
//       batnaReminder: { type: "string" }
//     },
//     required: [
//       "situationAnalysis",
//       "theirLikelyPosition",
//       "theirConstraints",
//       "ourLeveragePoints",
//       "recommendedStrategy",
//       "suggestedQuestions",
//       "redFlags",
//       "batnaReminder"
//     ]
//   }
// };

// [GROQ - TEMPORARY]
const GROQ_SCHEMA = {
  type: "object",
  properties: {
    situationAnalysis: { type: "string" },
    theirLikelyPosition: { type: "string" },
    theirConstraints: { type: "array", items: { type: "string" } },
    ourLeveragePoints: { type: "array", items: { type: "string" } },
    recommendedStrategy: { type: "string" },
    suggestedQuestions: { type: "array", items: { type: "string" } },
    redFlags: { type: "array", items: { type: "string" } },
    batnaReminder: { type: "string" }
  },
  required: [
    "situationAnalysis", "theirLikelyPosition", "theirConstraints", 
    "ourLeveragePoints", "recommendedStrategy", "suggestedQuestions", 
    "redFlags", "batnaReminder"
  ]
};

export class StrategyAgent {
  async run(setup: MeetingSetup, research: ResearchSummary): Promise<StrategyBrief> {
    // [GROQ TPM LIMIT] Free tier = 12k tokens/min. Truncate research to stay safe.
    // [ANTHROPIC - RESTORE LATER] Remove truncation when switching back to Claude
    const truncatedResearch = {
      ...research,
      sources: research.sources.slice(0, 5).map(s => ({
        id: s.id,
        title: s.title,
        url: s.url,
        snippet: s.snippet?.slice(0, 300), // cap each snippet at 300 chars
        sourceType: s.sourceType,
      })),
      findings: research.findings.slice(0, 8), // cap at 8 findings
      entitiesFound: research.entitiesFound?.slice(0, 5) ?? [],
    };

    const userPrompt = STRATEGY_USER_PROMPT
      .replace("{setup}", JSON.stringify(setup, null, 2))
      .replace("{research}", JSON.stringify(truncatedResearch, null, 2));

    // [ANTHROPIC - RESTORE LATER]
    // const client = getAnthropicClient();
    // const response = await client.messages.create({
    //   model: "claude-3-5-sonnet-20241022",
    //   max_tokens: 4096,
    //   temperature: 0.2, // low temp for strategic accuracy
    //   system: STRATEGY_SYSTEM_PROMPT,
    //   messages: [{ role: "user", content: userPrompt }],
    //   tools: [GENERATE_STRATEGY_TOOL],
    //   tool_choice: { type: "tool", name: "generate_strategy" }
    // });
    // const toolUseBlock = response.content.find((block) => block.type === "tool_use");
    // if (!toolUseBlock || toolUseBlock.type !== "tool_use") {
    //   throw new Error("Claude did not return a tool_use block for StrategyAgent.");
    // }
    // const input = toolUseBlock.input as Record<string, unknown>;

    // [GROQ - TEMPORARY] JSON mode replaces tool_use, with rate-limit retry
    const response = await groqWithRetry({
      model: 'llama-3.3-70b-versatile',
      messages: [
        { 
          role: 'system', 
          content: `${STRATEGY_SYSTEM_PROMPT}\n\nCRITICAL: Respond with ONLY valid JSON. No markdown, no backticks, no explanation. Raw JSON only matching this structure: ${JSON.stringify(GROQ_SCHEMA)}` 
        },
        { role: 'user', content: userPrompt }
      ],
      max_tokens: 4096,
      temperature: 0.2,
      response_format: { type: 'json_object' }
    });

    const raw = response.choices[0].message.content || "{}";
    let input: Record<string, unknown> = {};
    try {
      input = JSON.parse(raw);
    } catch (e) {
      console.error('[GROQ] JSON parse failed, raw response:', raw);
    }
    
    try {
      require('fs').writeFileSync('scratch/strategy_raw.json', JSON.stringify(input, null, 2));
    } catch (e) {}

    // Type coercion to ensure it matches StrategyBrief at runtime.
    return {
      situationAnalysis: String(input.situationAnalysis),
      theirLikelyPosition: String(input.theirLikelyPosition),
      theirConstraints: Array.isArray(input.theirConstraints) ? input.theirConstraints.map(String) : [],
      ourLeveragePoints: Array.isArray(input.ourLeveragePoints) ? input.ourLeveragePoints.map(String) : [],
      recommendedStrategy: String(input.recommendedStrategy),
      suggestedQuestions: (() => {
        const qs = input.suggestedQuestions || input.questions || input.suggested_questions || input.tacticalQuestions || [];
        const qList = Array.isArray(qs) ? qs : [];
        return [
          String(qList[0] || "?"),
          String(qList[1] || "?"),
          String(qList[2] || "?"),
          String(qList[3] || "?"),
          String(qList[4] || "?"),
        ] as [string, string, string, string, string];
      })(),
      redFlags: Array.isArray(input.redFlags) ? input.redFlags.map(String) : [],
      batnaReminder: String(input.batnaReminder),
    };
  }
}
