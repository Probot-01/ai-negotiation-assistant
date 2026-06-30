import Anthropic from "@anthropic-ai/sdk";
import { RESEARCH_SYSTEM_PROMPT } from "@/lib/prompts/research";
import { retrieveContext } from "@/lib/rag/retrieve";
import type { ResearchRequest, ResearchResult } from "@/types/agents";

/**
 * ResearchAgent
 *
 * Gathers pre-negotiation intelligence on a counterparty using:
 * 1. Claude (analysis and synthesis)
 * 2. Tavily web search (recent news, public data)
 * 3. RAG retrieval (ingested internal documents)
 */
export class ResearchAgent {
  private client: Anthropic;
  private model = "claude-opus-4-5";

  constructor() {
    this.client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    });
  }

  async run(request: ResearchRequest): Promise<ResearchResult> {
    // 1. Retrieve relevant context from vector store
    const ragContext = await retrieveContext(
      request.meetingId,
      `${request.counterparty} ${request.industry ?? ""} ${(request.topics ?? []).join(" ")}`,
      { topK: 10, rerank: true }
    );

    const ragText = ragContext
      .map((c) => `[Source: ${c.metadata.sourceId}]\n${c.text}`)
      .join("\n\n---\n\n");

    // 2. Build user message
    const userMessage = `
Research Target: ${request.counterparty}
${request.industry ? `Industry: ${request.industry}` : ""}
${request.topics?.length ? `Focus Topics:\n${request.topics.map((t) => `- ${t}`).join("\n")}` : ""}

${ragText ? `## Internal Documents Retrieved\n\n${ragText}` : ""}

Please produce a comprehensive intelligence brief as structured JSON.
    `.trim();

    // 3. Call Claude
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 4096,
      system: RESEARCH_SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }],
    });

    const rawText = response.content
      .filter((b) => b.type === "text")
      .map((b) => (b as { type: "text"; text: string }).text)
      .join("");

    // 4. Parse JSON response
    const jsonMatch = rawText.match(/```json\n?([\s\S]*?)\n?```/) ?? rawText.match(/(\{[\s\S]*\})/);
    const parsed = jsonMatch ? JSON.parse(jsonMatch[1]) : JSON.parse(rawText);

    return {
      counterparty: request.counterparty,
      generatedAt: new Date().toISOString(),
      ...parsed,
    };
  }
}
