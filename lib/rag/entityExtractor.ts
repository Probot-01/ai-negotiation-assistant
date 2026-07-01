import Anthropic from "@anthropic-ai/sdk";
import type { ExtractedEntity } from "@/types/entity";

let _client: Anthropic | null = null;

function getAnthropicClient(): Anthropic {
  if (!_client) {
    _client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    });
  }
  return _client;
}

const SYSTEM_PROMPT = `You extract structured entities from business text. You identify people, companies, products, financial figures, and important dates. You only extract entities that are clearly named — never infer or guess identities.`;

const EXTRACT_ENTITIES_TOOL: Anthropic.Tool = {
  name: "extract_entities",
  description: "Extracts structured entities from text.",
  input_schema: {
    type: "object",
    properties: {
      entities: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: {
              type: "string",
              description: "Canonical display name of the entity.",
            },
            type: {
              type: "string",
              enum: ["person", "company", "product", "financial_figure", "date"],
              description: "The semantic category of the entity.",
            },
            attributes: {
              type: "object",
              additionalProperties: {
                type: ["string", "number", "boolean", "null"],
              },
              description: "Key-value pairs from the text (e.g., role, statements, figures).",
            },
            relatedClaims: {
              type: "array",
              items: {
                type: "string",
              },
              description: "Specific claims tied to this entity from the text.",
            },
          },
          required: ["name", "type", "attributes", "relatedClaims"],
        },
      },
    },
    required: ["entities"],
  },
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
  const client = getAnthropicClient();

  const userPrompt = `
Extract entities with: name, type, attributes (key-value pairs from the text — role, statements, figures), relatedClaims (specific claims tied to this entity). Only include named entities, never generic references like "the company" or "they."

Text to analyze:
${text}
  `.trim();

  const response = await client.messages.create({
    model: "claude-3-5-sonnet-20241022",
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: userPrompt }],
    tools: [EXTRACT_ENTITIES_TOOL],
    // Force the model to use the tool
    tool_choice: { type: "tool", name: "extract_entities" },
  });

  // Find the tool_use block in the response
  const toolUseBlock = response.content.find((block) => block.type === "tool_use");

  if (!toolUseBlock || toolUseBlock.type !== "tool_use") {
    throw new Error("Claude did not return a tool_use block despite forced tool_choice.");
  }

  // Anthropic's SDK types the input as `unknown`, but we know it matches our schema
  const input = toolUseBlock.input as {
    entities: Array<{
      name: string;
      type: "person" | "company" | "product" | "financial_figure" | "date";
      attributes: Record<string, string | number | boolean | null>;
      relatedClaims: string[];
    }>;
  };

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
