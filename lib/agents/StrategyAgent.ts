import Anthropic from "@anthropic-ai/sdk";
import { STRATEGY_SYSTEM_PROMPT } from "@/lib/prompts/strategy";
import { retrieveContext } from "@/lib/rag/retrieve";
import type { StrategyRequest } from "@/types/agents";

/**
 * StrategyAgent
 *
 * Generates a pre-meeting negotiation playbook using:
 * - Session objectives, BATNA, and constraints
 * - Counterparty research profile
 * - RAG-retrieved internal documents
 *
 * Returns a streaming response for the strategy endpoint.
 */
export class StrategyAgent {
  private client: Anthropic;
  private model = "claude-opus-4-5";

  constructor() {
    this.client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    });
  }

  async runStreaming(request: StrategyRequest): Promise<ReadableStream<Uint8Array>> {
    // Retrieve additional RAG context if not already provided
    const ragChunks =
      request.ragContext ??
      (
        await retrieveContext(
          request.meetingId,
          request.objectives.join(". "),
          { topK: 4 }
        )
      ).map((c) => c.text);

    const userMessage = `
## Session Objectives
${request.objectives.map((o) => `- ${o}`).join("\n")}

${request.batna ? `## My BATNA\n${request.batna}` : ""}

${request.constraints?.length ? `## Constraints\n${request.constraints.map((c) => `- ${c}`).join("\n")}` : ""}

${request.counterpartyProfile ? `## Counterparty Profile\n${request.counterpartyProfile}` : ""}

${ragChunks.length ? `## Relevant Internal Documents\n${ragChunks.join("\n\n---\n\n")}` : ""}

Generate a complete negotiation playbook for this session.
    `.trim();

    // Create streaming response using Anthropic SDK
    const stream = await this.client.messages.stream({
      model: this.model,
      max_tokens: 4096,
      system: STRATEGY_SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }],
    });

    // Convert Anthropic stream to Web ReadableStream
    const encoder = new TextEncoder();
    return new ReadableStream<Uint8Array>({
      async start(controller) {
        for await (const event of stream) {
          if (
            event.type === "content_block_delta" &&
            event.delta.type === "text_delta"
          ) {
            controller.enqueue(encoder.encode(event.delta.text));
          }
        }
        controller.close();
      },
    });
  }
}
