import Anthropic from "@anthropic-ai/sdk";
import { RECAP_SYSTEM_PROMPT } from "@/lib/prompts/recap";
import type { RecapRequest, RecapResult } from "@/types/agents";

/**
 * RecapAgent
 *
 * Post-meeting debrief agent. Processes the full transcript after a
 * negotiation session ends and generates a structured analysis report.
 */
export class RecapAgent {
  private client: Anthropic;
  private model = "claude-opus-4-5";

  constructor() {
    this.client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    });
  }

  async run(request: RecapRequest): Promise<RecapResult> {
    const duration =
      request.meetingStartedAt && request.meetingEndedAt
        ? this.formatDuration(request.meetingStartedAt, request.meetingEndedAt)
        : null;

    const userMessage = `
## Session Objectives
${request.objectives.map((o) => `- ${o}`).join("\n")}

${duration ? `## Meeting Duration\n${duration}` : ""}

## Full Transcript
${request.fullTranscript}

Please generate a comprehensive post-negotiation debrief report as structured JSON.
    `.trim();

    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 6000,
      system: RECAP_SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }],
    });

    const rawText = response.content
      .filter((b) => b.type === "text")
      .map((b) => (b as { type: "text"; text: string }).text)
      .join("");

    const jsonMatch = rawText.match(/```json\n?([\s\S]*?)\n?```/) ?? rawText.match(/(\{[\s\S]*\})/);
    const parsed: RecapResult = jsonMatch ? JSON.parse(jsonMatch[1]) : JSON.parse(rawText);

    return parsed;
  }

  private formatDuration(start: string, end: string): string {
    const ms = new Date(end).getTime() - new Date(start).getTime();
    const mins = Math.floor(ms / 60000);
    const hours = Math.floor(mins / 60);
    return hours > 0 ? `${hours}h ${mins % 60}m` : `${mins}m`;
  }
}
