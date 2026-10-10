import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";
import type { StrategyBrief } from "@/types/strategy";
import { ResearchAgent } from "./researchAgent";
import { StrategyAgent } from "./strategyAgent";

export type ProgressCallback = (stage: string, message?: string, data?: unknown) => void;


export class Orchestrator {
  /**
   * Main entrypoint for preparing a meeting brief.
   * Coordinates the Research and Strategy agents, handling fallback scenarios.
   */
  async prepareMeetingBrief(setup: MeetingSetup, meetingId: string, onProgress?: ProgressCallback): Promise<{ research: ResearchSummary; strategy: StrategyBrief }> {
    console.log(`[Orchestrator] Starting brief preparation for meeting ${meetingId}`);
    
    let researchSummary: ResearchSummary;
    const t0 = Date.now();

    if (onProgress) onProgress('researching', `Investigating ${setup.counterpartyCompany}...`);

    // 1. Run Research Agent. If web research fails entirely, keep going: a brief
    // built from the meeting setup alone is more useful than an error screen.
    try {
      const researchAgent = new ResearchAgent();
      researchSummary = await researchAgent.run(setup, meetingId);
      console.log(`[Orchestrator] Research succeeded in ${Date.now() - t0}ms`);
    } catch (err) {
      console.error(`[Orchestrator] Research agent failed, continuing without web research:`, err);
      researchSummary = Orchestrator.emptyResearch();
    }

    if (onProgress) onProgress('research_complete', undefined, researchSummary);
    if (onProgress) onProgress('strategizing', 'Building your strategy brief...');

    // 2. Run Strategy Agent
    const t2 = Date.now();
    try {
      const strategyAgent = new StrategyAgent();
      const strategyBrief = await strategyAgent.run(setup, researchSummary);
      console.log(`[Orchestrator] StrategyAgent completed in ${Date.now() - t2}ms`);
      
      if (onProgress) onProgress('complete', undefined, { research: researchSummary, strategy: strategyBrief });
      return { research: researchSummary, strategy: strategyBrief };
    } catch (strategyError) {
      console.error(`[Orchestrator] StrategyAgent failed:`, strategyError);
      
      // 4. Graceful Degradation: Return research with an empty/error strategy brief
      const strategyBrief = this.getEmptyStrategyWithError(this.explainFailure(strategyError instanceof Error ? strategyError : new Error(String(strategyError))));
      if (onProgress) onProgress('complete', undefined, { research: researchSummary, strategy: strategyBrief });
      
      return { research: researchSummary, strategy: strategyBrief };
    }
  }

  /**
   * Converts technical errors into user-facing messages.
   */
  public explainFailure(error: Error): string {
    const msg = error.message.toLowerCase();
    
    if (msg.includes("timeout") || msg.includes("taking longer")) {
      return "Strategy generation timed out. This can happen when dealing with very large amounts of research data.";
    }
    
    if (msg.includes("rate limit") || msg.includes("429")) {
      return "The AI provider is currently overwhelmed (rate limited). Please try generating the strategy again in a few moments.";
    }
    
    if (error.name === "UsageCapError") {
      return error.message;
    }

    if (msg.includes("declined") || msg.includes("max_tokens")) {
      return "The AI could not produce a complete strategy this time. Please try again.";
    }
    
    return "An unexpected error occurred while generating the strategy: " + error.message;
  }

  /**
   * Generates a strategy brief populated with error messages so the UI doesn't crash
   * and the user can still access the raw research.
   */
  private getEmptyStrategyWithError(errorMessage: string): StrategyBrief {
    const errText = `[ERROR: ${errorMessage}]`;
    return {
      situationAnalysis: errText,
      theirLikelyPosition: errText,
      theirConstraints: [errText],
      ourLeveragePoints: [errText],
      recommendedStrategy: errText,
      suggestedQuestions: [errText, errText, errText, errText, errText],
      redFlags: [errText],
      batnaReminder: errText,
    };
  }

  /** Research result used when web search is unavailable. */
  static emptyResearch(): ResearchSummary {
    return {
      sources: [],
      findings: [],
      entitiesFound: [],
      gaps: ["Web research was unavailable for this meeting, so the brief is based on your setup only."],
    };
  }
}
