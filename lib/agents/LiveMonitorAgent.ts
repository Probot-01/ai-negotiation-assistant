import Anthropic from "@anthropic-ai/sdk";
import { LIVE_MONITOR_SYSTEM_PROMPT } from "@/lib/prompts/liveMonitor";
import type { AnalyzeRequest } from "@/types/agents";

/**
 * LiveMonitorAgent
 *
 * Processes real-time transcript chunks during an active negotiation.
 * Streams back tactical suggestions and tactic detections instantly.
 *
 * Latency-optimized: uses claude-haiku for fastest response times.
 */
export class LiveMonitorAgent {
  private client: Anthropic;
  // Use Haiku for live analysis — latency is critical here
  private model = "claude-haiku-4-5";

  constructor() {
    this.client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    });
  }

  async runStreaming(request: AnalyzeRequest): Promise<ReadableStream<Uint8Array>> {
    const userMessage = `
## Latest Transcript Chunk
"${request.transcriptChunk}"

${request.conversationSummary ? `## Conversation Summary So Far\n${request.conversationSummary}` : ""}

${request.sessionContext ? `## Session Context\n${request.sessionContext}` : ""}

Analyze this chunk and provide real-time coaching.
    `.trim();

    const stream = await this.client.messages.stream({
      model: this.model,
      max_tokens: 512, // Keep responses tight for real-time use
      system: LIVE_MONITOR_SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }],
    });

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
