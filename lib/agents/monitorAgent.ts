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
import { openaiWithRetry } from '@/lib/openaiClient'

import type { ConversationState } from "./conversationState";
import { analyzeSentiment } from "@/lib/agents/sentimentAnalyzer";
import { queryGraph } from "@/lib/db/knowledgeGraph";
import { retrieveContext } from "@/lib/rag/retrieve";
import type { LiveInsight } from "@/types/insight";

/**
 * HARD RULE: This agent must NEVER be tempted to pad its output to seem more useful. 
 * An empty array is a valid and often correct response. The product fails if users 
 * learn to ignore the panel because it's noisy.
 */

// [ANTHROPIC - RESTORE LATER]
// const GENERATE_INSIGHTS_TOOL: Anthropic.Tool = {
//   name: "generate_insights",
//   description: "Returns insights generated from the live meeting context.",
//   input_schema: {
//     type: "object",
//     properties: {
//       insights: {
//         type: "array",
//         items: {
//           type: "object",
//           properties: {
//             id: { type: "string", description: "UUID for the insight" },
//             type: { type: "string", enum: ["opportunity", "warning", "question", "flag", "commitment"] },
//             text: { type: "string" },
//             tier: { type: "string", enum: ["interrupt", "pause", "query"] },
//             relatedEntityIds: { type: "array", items: { type: "string" } },
//             timestamp: { type: "string", description: "ISO string" },
//             sourceQuote: { type: "string" }
//           },
//           required: ["id", "type", "text", "tier", "relatedEntityIds", "timestamp"]
//         },
//         description: "Max 3 insights. Can be empty if nothing notable happened.",
//       }
//     },
//     required: ["insights"]
//   }
// };

// [GROQ - TEMPORARY]
const GROQ_INSIGHTS_SCHEMA = {
  type: "object",
  properties: {
    insights: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          type: { type: "string", enum: ["opportunity", "warning", "question", "flag", "commitment"] },
          text: { type: "string" },
          tier: { type: "string", enum: ["interrupt", "pause", "query"] },
          relatedEntityIds: { type: "array", items: { type: "string" } },
          timestamp: { type: "string" },
          sourceQuote: { type: "string" }
        },
        required: ["id", "type", "text", "tier", "relatedEntityIds", "timestamp"]
      }
    }
  },
  required: ["insights"]
};

export class MonitorAgent {
  async analyze(
    conversationState: ConversationState, 
    meetingId: string, 
    cachedSystemPrompt: string
  ): Promise<LiveInsight[]> {
    // [ANTHROPIC - RESTORE LATER]
    // const client = getAnthropicClient();
    
    // Run 1, 2, 3 in parallel
    const [sentimentSignal, graphData, ragChunks] = await Promise.all([
      Promise.resolve(analyzeSentiment(conversationState.recentTurns)),
      Promise.resolve(queryGraph(meetingId, conversationState.extractMentionedNames())),
      retrieveContext(meetingId, conversationState.getFullContext()).catch(err => {
        console.warn('[MonitorAgent] RAG context retrieval failed:', err.message);
        return [];
      })
    ]);

    const recentTurnsFormatted = conversationState.recentTurns
      .map(t => `${t.speaker.toUpperCase()}: ${t.text}`)
      .join('\n');

    const ragFormatted = ragChunks
      .map((c, i) => `[Fact ${i+1}] ${c.text}`)
      .join('\n');

    const graphFormatted = graphData
      .map(g => `${g.entity.name}: ${JSON.stringify(g.entity.attributes)} (Related: ${g.related.map(r => r.name).join(', ')})`)
      .join('\n');

    const userMessage = `LIVE CONVERSATION (most recent):
${recentTurnsFormatted || "None yet."}

RELEVANT BACKGROUND (from research):
${ragFormatted || "No relevant background found."}

ENTITIES MENTIONED:
${graphFormatted || "No known entities mentioned."}

CONVERSATION SIGNALS:
- Hedge score: ${sentimentSignal.hedgeScore} (counterparty)
- Resistance level: ${sentimentSignal.resistanceLevel}
- Enthusiasm markers: ${sentimentSignal.enthusiasmMarkers}

Analyze this moment in the negotiation. Return AT MOST 3 insights. Return an EMPTY ARRAY if nothing notable has happened — it is completely acceptable and often correct to return nothing. Prioritize:
1. Any commitment or concession just made by either party (tier: interrupt)
2. Any contradiction between what's being said and what we know from research (tier: interrupt)
3. A specific, askable question that would advance our position right now (tier: pause)
4. A pattern worth noting if sentiment signals are notable (tier: pause)

Every insight must be traceable to something specific just said or a specific retrieved fact. Never give generic advice.`;

    // [ANTHROPIC - RESTORE LATER]
    // const response = await client.messages.create({
    //   model: "claude-3-5-sonnet-20241022",
    //   max_tokens: 1500,
    //   temperature: 0,
    //   system: cachedSystemPrompt,
    //   messages: [{ role: "user", content: userMessage }],
    //   tools: [GENERATE_INSIGHTS_TOOL],
    //   tool_choice: { type: "tool", name: "generate_insights" }
    // });
    // const toolUseBlock = response.content.find(b => b.type === "tool_use");
    // if (!toolUseBlock || toolUseBlock.type !== "tool_use") {
    //   return [];
    // }
    // const input = toolUseBlock.input as Record<string, unknown>;
    // if (!Array.isArray(input.insights)) {
    //   return [];
    // }

    // [GROQ - TEMPORARY] JSON mode with retry
    const response = await openaiWithRetry({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: `${cachedSystemPrompt}\n\nCRITICAL: Respond with ONLY valid JSON. No markdown, no backticks, no explanation. Raw JSON only matching this structure: ${JSON.stringify(GROQ_INSIGHTS_SCHEMA)}` },
        { role: 'user', content: userMessage }
      ],
      max_tokens: 1500,
      temperature: 0,
      response_format: { type: 'json_object' }
    });

    const raw = response.choices[0].message.content || "{}";
    let input: Record<string, unknown> = {};
    try {
      input = JSON.parse(raw);
    } catch(e) {
      console.error('[OpenAI] JSON parse failed in MonitorAgent:', raw);
    }

    if (!Array.isArray(input.insights)) {
      return [];
    }

    const insights = input.insights as LiveInsight[];

    for (const insight of insights) {
      if (insight.type === "commitment") {
        conversationState.commitments.push({
          id: insight.id || crypto.randomUUID(),
          speaker: "them", // Default assumption for extraction; could be enhanced with prompt parsing
          text: insight.sourceQuote || insight.text,
          timestamp: insight.timestamp,
          confirmed: false
        });
      }
    }

    return insights;
  }
}
