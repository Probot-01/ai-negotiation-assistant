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
import groq, { groqWithRetry } from '@/lib/groqClient'

import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary, ResearchSource, ResearchFinding } from "@/types/research";
import type { StrategyBrief } from "@/types/strategy";
import { ResearchAgent } from "./researchAgent";
import { StrategyAgent } from "./strategyAgent";
import { extractEntities } from "@/lib/rag/entityExtractor";
import { ingestDocument } from "@/lib/rag/retrieve";
import { addEntities } from "@/lib/db/knowledgeGraph";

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

    // 1. Run Research Agent
    try {
      const researchAgent = new ResearchAgent();
      researchSummary = await researchAgent.run(setup, meetingId);
      console.log(`[Orchestrator] Research succeeded: ${researchSummary.sources.length} sources in ${Date.now() - t0}ms`);
    } catch (err) {
      console.error(`[Orchestrator] Research agent threw:`, err);
      throw err; // re-throw so the API route sees it
    }

    if (onProgress) onProgress('research_complete', undefined, researchSummary);
    if (onProgress) onProgress('strategizing', 'Building your strategy brief...');

    // Pause to avoid hitting Groq's rate limit after the research burst of calls
    // [ANTHROPIC - RESTORE LATER] Remove this sleep when switching back to Claude
    console.log('[Orchestrator] Research complete. Pausing 5s before strategy to avoid rate limits...');
    await new Promise(resolve => setTimeout(resolve, 5000));
    console.log('[Orchestrator] Starting strategy agent...');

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
    
    if (msg.includes("tool_use")) {
      return "The AI failed to format its strategy correctly. This is a rare anomaly — please try again.";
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

  /**
   * A simpler, fixed-search fallback if the complex ReAct loop fails.
   */
  private async fallbackResearch(setup: MeetingSetup, meetingId: string): Promise<ResearchSummary> {
    const queries = [
      `${setup.counterpartyCompany} recent news financials 2024`,
      `${setup.counterpartyCompany} ${setup.counterpartyContact} ${setup.counterpartyRole}`
    ];
    
    const sources: ResearchSource[] = [];
    const findings: ResearchFinding[] = [];
    
    // Perform fixed searches
    for (const query of queries) {
      const tavilyResponse = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: process.env.TAVILY_API_KEY,
          query,
          search_depth: "basic",
          max_results: 3,
        }),
      });

      if (tavilyResponse.ok) {
        const tavilyData = await tavilyResponse.json();
        const newSources: ResearchSource[] = (tavilyData.results || []).map((r: Record<string, unknown>) => ({
          id: crypto.randomUUID(),
          title: String(r.title),
          url: String(r.url),
          snippet: String(r.content),
          sourceType: "research"
        }));
        sources.push(...newSources);
      }
    }

    if (sources.length === 0) {
      throw new Error("Fallback research failed to retrieve any sources.");
    }

    // Extract findings using Claude
    const observePrompt = `
Here are search results for ${setup.counterpartyCompany}:
${JSON.stringify(sources, null, 2)}

Extract factual findings relevant to a negotiation about ${setup.meetingTopic}. 
Note confidence (high/medium/low) based on source quality. Use the 'id' field from the sources as 'supportingSourceIds'.
    `.trim();

    // [ANTHROPIC - RESTORE LATER]
    // const client = getAnthropicClient();
    // const observeResponse = await client.messages.create({
    //   model: "claude-3-5-sonnet-20241022",
    //   max_tokens: 1000,
    //   temperature: 0,
    //   tools: [EXTRACT_FINDINGS_TOOL],
    //   tool_choice: { type: "tool", name: "extract_findings" },
    //   messages: [{ role: "user", content: observePrompt }]
    // });
    // const toolUseBlock = observeResponse.content.find((block) => block.type === "tool_use");
    // if (toolUseBlock && toolUseBlock.type === "tool_use") {
    //   const input = toolUseBlock.input as Record<string, unknown>;
    //   if (input.findings && Array.isArray(input.findings)) {
    //     findings.push(...input.findings);
    //   }
    // }

    // [GROQ - TEMPORARY] JSON mode
    const GROQ_SCHEMA = {
      type: "object",
      properties: {
        findings: {
          type: "array",
          items: {
            type: "object",
            properties: {
              claim: { type: "string" },
              supportingSourceIds: { type: "array", items: { type: "string" } },
              confidence: { type: "string", enum: ["high", "medium", "low"] }
            },
            required: ["claim", "supportingSourceIds", "confidence"]
          }
        },
        gaps: { type: "array", items: { type: "string" } }
      },
      required: ["findings", "gaps"]
    };

    const observeResponse = await groqWithRetry({
      model: 'llama-3.3-70b-versatile',
      messages: [
        { role: 'system', content: `CRITICAL: Respond with ONLY valid JSON. No markdown, no backticks, no explanation. Raw JSON only matching this structure: ${JSON.stringify(GROQ_SCHEMA)}` },
        { role: 'user', content: observePrompt }
      ],
      max_tokens: 1000,
      temperature: 0,
      response_format: { type: 'json_object' }
    });

    const raw = observeResponse.choices[0].message.content || "{}";
    let input: Record<string, unknown> = {};
    try {
      input = JSON.parse(raw);
    } catch(e) {
      console.error('[GROQ] JSON parse failed', raw);
    }

    if (input.findings && Array.isArray(input.findings)) {
      findings.push(...input.findings);
    }

    // Ingest into RAG & Knowledge Graph
    const allEntities = [];
    for (const source of sources) {
      try {
        const extracted = await extractEntities(source.snippet, source.id);
        allEntities.push(...extracted);
      } catch (err) {
        console.warn(`[Orchestrator Fallback] Entity extraction failed for source ${source.id}`, err);
      }
      try {
        await ingestDocument(meetingId, source.snippet, {
          sourceId: source.id,
          sourceType: "research",
        });
      } catch (err) {
        console.warn(`[Orchestrator Fallback] RAG ingestion failed for source ${source.id}`, err);
      }
    }

    if (allEntities.length > 0) {
      try {
        addEntities(meetingId, allEntities);
      } catch (err) {
        console.warn(`[Orchestrator Fallback] Knowledge Graph insertion failed`, err);
      }
    }

    return {
      sources,
      findings,
      entitiesFound: allEntities,
      gaps: ["Advanced dynamic research was unavailable. Proceeding with basic fixed searches."]
    };
  }
}
