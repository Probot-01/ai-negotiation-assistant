import { generateObject } from "ai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { MeetingRecapSchema, type MeetingRecap } from "@/types/recap";
import type { MeetingSetup } from "@/types/meeting";
import type { StrategyBrief } from "@/types/strategy";
import type { Commitment } from "@/types/commitment";

export class RecapAgent {
  async run(
    setup: MeetingSetup,
    fullTranscript: string,
    strategy: StrategyBrief,
    commitments: Commitment[]
  ): Promise<MeetingRecap> {
    const anthropic = createAnthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    });

    const { object } = await generateObject({
      model: anthropic("claude-3-5-sonnet-20241022"),
      schema: MeetingRecapSchema,
      temperature: 0,
      system: `You are an expert at extracting structured intelligence from negotiation transcripts. Be precise and specific — only reference things actually said. Compare the actual outcome against the original strategy brief to assess what worked and what didn't.

CRITICAL: whatWorked and whatToImprove must explicitly reference the ORIGINAL strategy ("the brief recommended holding firm on X, and that approach worked because..."). This comparison against the pre-meeting plan is what makes the recap genuinely useful rather than a generic summary.`,
      prompt: `
ORIGINAL STRATEGY:
${JSON.stringify(strategy, null, 2)}

PRE-MEETING SETUP:
${JSON.stringify(setup, null, 2)}

EXTRACTED COMMITMENTS (Review and refine these, separating them into commitmentsUs and commitmentsThem):
${JSON.stringify(commitments, null, 2)}

FULL TRANSCRIPT:
${fullTranscript}

Please generate the structured recap now.
`,
    });

    return object as MeetingRecap;
  }
}
