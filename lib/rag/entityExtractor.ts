// [ANTHROPIC - RESTORE LATER]
// import Anthropic from "@anthropic-ai/sdk";
// let _client: Anthropic | null = null;
// function getAnthropicClient(): Anthropic {
//   if (!_client) {
//     _client = new Anthropic({
//       apiKey: process.env.ANTHROPIC_API_KEY,
//     });
//   }
//   return _client;
// }

// [GROQ - TEMPORARY]
import groq, { groqWithRetry } from '@/lib/groqClient'

const SYSTEM_PROMPT = `You extract structured entities from business text. You identify people, companies, products, financial figures, and important dates. You only extract entities that are clearly named — never infer or guess identities.`;

// [ANTHROPIC - RESTORE LATER]
// const EXTRACT_ENTITIES_TOOL: Anthropic.Tool = {
//   name: "extract_entities",
//   description: "Extracts structured entities from text.",
//   input_schema: {
//     type: "object",
//     properties: {
//       entities: {
//         type: "array",
//         items: {
//           type: "object",
//           properties: {
//             name: {
//               type: "string",
//               description: "Canonical display name of the entity.",
//             },
//             type: {
//               type: "string",
//               enum: ["person", "company", "product", "financial_figure", "date"],
//               description: "The semantic category of the entity.",
//             },
//             attributes: {
//               type: "object",
//               additionalProperties: {
//                 type: ["string", "number", "boolean", "null"],
//               },
//               description: "Key-value pairs from the text (e.g., role, statements, figures).",
//             },
//             relatedClaims: {
//               type: "array",
//               items: {
//                 type: "string",
//               },
//               description: "Specific claims tied to this entity from the text.",
//             },
//           },
//           required: ["name", "type", "attributes", "relatedClaims"],
//         },
//       },
//     },
//     required: ["entities"],
//   },
// };

// [GROQ - TEMPORARY]
const GROQ_SCHEMA = {
  type: "object",
  properties: {
    entities: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          type: { type: "string", enum: ["person", "company", "product", "financial_figure", "date"] },
          attributes: { type: "object" },
          relatedClaims: { type: "array", items: { type: "string" } }
        },
        required: ["name", "type", "attributes", "relatedClaims"]
      }
    }
  },
  required: ["entities"]
};

/**
 * extractEntities
 *
 * Uses Claude's forced tool-use feature to extract entities from raw text.
 * By forcing tool use, we bypass standard text generation and guarantee a
 * strictly typed JSON payload conforming to our input_schema.
 */
export async function extractEntities(
  text: string,
  sourceId: string
): Promise<ExtractedEntity[]> {
  const userPrompt = `
Extract entities with: name, type, attributes (key-value pairs from the text — role, statements, figures), relatedClaims (specific claims tied to this entity). Only include named entities, never generic references like "the company" or "they."

Text to analyze:
${text}
  `.trim();

  // [ANTHROPIC - RESTORE LATER]
  // const client = getAnthropicClient();
  // const response = await client.messages.create({
  //   model: "claude-3-5-sonnet-20241022",
  //   max_tokens: 4096,
  //   system: SYSTEM_PROMPT,
  //   messages: [{ role: "user", content: userPrompt }],
  //   tools: [EXTRACT_ENTITIES_TOOL],
  //   tool_choice: { type: "tool", name: "extract_entities" },
  // });
  // const toolUseBlock = response.content.find((block) => block.type === "tool_use");
  // if (!toolUseBlock || toolUseBlock.type !== "tool_use") {
  //   throw new Error("Claude did not return a tool_use block despite forced tool_choice.");
  // }
  // const input = toolUseBlock.input as { ... };

  // [GROQ - TEMPORARY] JSON mode replaces tool_use, with retry
  const response = await groqWithRetry({
    model: 'llama-3.3-70b-versatile',
    messages: [
      { 
        role: 'system', 
        content: `${SYSTEM_PROMPT}\n\nCRITICAL: Respond with ONLY valid JSON. No markdown, no backticks, no explanation. Raw JSON only matching this structure: ${JSON.stringify(GROQ_SCHEMA)}` 
      },
      { role: 'user', content: userPrompt }
    ],
    max_tokens: 4096,
    temperature: 0,
    response_format: { type: 'json_object' }
  });

  const raw = response.choices[0].message.content || "{}";
  let input: any = { entities: [] };
  try {
    input = JSON.parse(raw);
  } catch (e) {
    console.error('[GROQ] JSON parse failed, raw response:', raw);
  }

  const entities = input.entities ?? [];

  // Map to the final domain type, attaching sourceId and a UUID
  return entities.map((entity) => ({
    id: crypto.randomUUID(),
    sourceId,
    name: entity.name,
    type: entity.type,
    attributes: entity.attributes || {},
    relatedClaims: entity.relatedClaims || [],
  }));
}
