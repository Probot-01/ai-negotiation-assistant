// [ANTHROPIC - RESTORE LATER]
// import { generateObject } from "ai";
// import { createAnthropic } from "@ai-sdk/anthropic";

// [GROQ - TEMPORARY]
import groq, { groqWithRetry } from '@/lib/groqClient'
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
    // [ANTHROPIC - RESTORE LATER]
    // const anthropic = createAnthropic({
    //   apiKey: process.env.ANTHROPIC_API_KEY,
    // });
    // const { object } = await generateObject({
    //   model: anthropic("claude-3-5-sonnet-20241022"),
    //   schema: MeetingRecapSchema,
    //   temperature: 0,
    //   system: `...`,
    //   prompt: `...`,
    // });
    // return object as MeetingRecap;

    // [GROQ - TEMPORARY]
    const GROQ_RECAP_SCHEMA = {
      type: "object",
      properties: {
        outcome: { type: "string" },
        commitmentsUs: { type: "array", items: { type: "object" } },
        commitmentsThem: { type: "array", items: { type: "object" } },
        actionItems: { type: "array", items: { type: "object", properties: { task: { type: "string" }, owner: { type: "string" }, deadline: { type: "string" } } } },
        keyMoments: { type: "array", items: { type: "string" } },
        whatWorked: { type: "string" },
        whatToImprove: { type: "string" },
        nextSteps: { type: "array", items: { type: "string" } },
        followUpEmail: { type: "string" }
      },
      required: ["outcome", "commitmentsUs", "commitmentsThem", "actionItems", "keyMoments", "whatWorked", "whatToImprove", "nextSteps", "followUpEmail"]
    };

    const systemPrompt = `You are an expert at extracting structured intelligence from negotiation transcripts. Be precise and specific — only reference things actually said. Compare the actual outcome against the original strategy brief to assess what worked and what didn't.

CRITICAL: whatWorked and whatToImprove must explicitly reference the ORIGINAL strategy ("the brief recommended holding firm on X, and that approach worked because..."). This comparison against the pre-meeting plan is what makes the recap genuinely useful rather than a generic summary.

CRITICAL: Respond with ONLY valid JSON. No markdown, no backticks, no explanation. Raw JSON only matching this structure: ${JSON.stringify(GROQ_RECAP_SCHEMA)}`;

    // [GROQ TPM LIMIT] Free tier = 12k tokens/min. 
    // Truncate to ensure the prompt fits within the tiny remaining quota after strategy generation.
    const truncatedStrategy = {
      outcome: strategy.recommendedStrategy?.slice(0, 500),
      redFlags: strategy.redFlags?.slice(0, 3)
    };
    
    // Keep only the most recent part of the transcript (e.g. the last ~1000 words)
    const truncatedTranscript = fullTranscript.length > 5000 
      ? "...[truncated]..." + fullTranscript.slice(-5000) 
      : fullTranscript;

    const userPrompt = `
ORIGINAL STRATEGY SUMMARY:
${JSON.stringify(truncatedStrategy, null, 2)}

PRE-MEETING SETUP:
${JSON.stringify(setup, null, 2)}

EXTRACTED COMMITMENTS:
${JSON.stringify(commitments || [], null, 2)}

FULL TRANSCRIPT (Truncated):
${truncatedTranscript}

Please generate the structured recap now.
`;

    const response = await groqWithRetry({
      model: 'llama-3.3-70b-versatile',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      temperature: 0,
      response_format: { type: 'json_object' }
    });

    const raw = response.choices[0].message.content || "{}";
    let parsed: any = {};
    try {
      parsed = JSON.parse(raw);
    } catch(e) {
      console.error('[GROQ] JSON parse failed, raw response:', raw);
    }

    const validated = MeetingRecapSchema.safeParse(parsed);
    if (!validated.success) {
      console.error('[GROQ] Zod validation failed:', validated.error);
      return parsed as MeetingRecap; // Fallback
    }

    return validated.data;
  }
}
