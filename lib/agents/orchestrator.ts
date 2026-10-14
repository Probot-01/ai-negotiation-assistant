import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";
import type { StrategyBrief } from "@/types/strategy";
import { ResearchAgent } from "./researchAgent";
import { MAX_DOC_EXCERPTS, StrategyAgent, type DocumentContext } from "./strategyAgent";
import { embedQuery } from "@/lib/rag/embedder";
import { queryChunks } from "@/lib/db/vectorStore";
import { listEntities } from "@/lib/db/knowledgeGraph";

export type ProgressCallback = (stage: string, message?: string, data?: unknown) => void;

export interface PrepareOptions {
  /** Research from an earlier run: skips web research and only rebuilds the strategy. */
  research?: ResearchSummary;
  /** Aborted when the client goes away; the pipeline stops at the next stage boundary. */
  signal?: AbortSignal;
}

/** Thrown when the pipeline stops early because its signal was aborted. */
export class PipelineAbortedError extends Error {
  constructor() {
    super("Brief preparation was cancelled");
    this.name = "PipelineAbortedError";
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new PipelineAbortedError();
}

/**
 * The uploaded-document chunks most relevant to what the user wants from this
 * meeting, plus the entities extracted from those documents. Only chunks from
 * /api/ingest uploads (sourceType "upload") are used: web research reaches the
 * brief through its findings already.
 */
export async function retrieveDocumentContext(setup: MeetingSetup, meetingId: string): Promise<DocumentContext> {
  const query = [setup.userGoal, setup.meetingTopic, setup.walkAwayCondition]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join("\n");

  const [chunks, entities] = await Promise.all([
    query
      ? embedQuery(query).then((vector) => queryChunks(meetingId, vector, MAX_DOC_EXCERPTS, { sourceType: "upload" }))
      : Promise.resolve([]),
    Promise.resolve().then(() => listEntities(meetingId, 25)),
  ]);

  return {
    excerpts: chunks.map((c) => ({ text: c.text, sourceId: c.metadata.sourceId, filename: c.metadata.filename })),
    entities,
  };
}


export class Orchestrator {
  /**
   * Main entrypoint for preparing a meeting brief.
   * Coordinates the Research and Strategy agents, handling fallback scenarios.
   */
  async prepareMeetingBrief(
    setup: MeetingSetup,
    meetingId: string,
    onProgress?: ProgressCallback,
    options: PrepareOptions = {}
  ): Promise<{ research: ResearchSummary; strategy: StrategyBrief }> {
    const { signal } = options;
    console.log(`[Orchestrator] Starting brief preparation for meeting ${meetingId}${options.research ? " (strategy only)" : ""}`);
    
    let researchSummary: ResearchSummary;
    const t0 = Date.now();

    // Uploaded documents were ingested during setup, so look them up alongside web research.
    // A retrieval failure (Chroma down, embedder error) only loses the excerpts, never the brief.
    const documentsPromise = retrieveDocumentContext(setup, meetingId).catch((err): DocumentContext | null => {
      console.error(`[Orchestrator] Document retrieval failed, continuing without uploaded documents:`, err);
      return null;
    });

    if (options.research) {
      // 1. Research already done (a retry of the strategy step): reuse it as is.
      researchSummary = options.research;
    } else {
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
    }
    throwIfAborted(signal);

    if (onProgress) onProgress('research_complete', undefined, researchSummary);
    if (onProgress) onProgress('strategizing', 'Building your strategy brief...');

    const documents = await documentsPromise;
    throwIfAborted(signal);

    // 2. Run Strategy Agent
    const t2 = Date.now();
    try {
      const strategyAgent = new StrategyAgent();
      const strategyBrief = await strategyAgent.run(setup, researchSummary, documents);
      throwIfAborted(signal);
      console.log(`[Orchestrator] StrategyAgent completed in ${Date.now() - t2}ms`);
      
      if (onProgress) onProgress('complete', undefined, { research: researchSummary, strategy: strategyBrief });
      return { research: researchSummary, strategy: strategyBrief };
    } catch (strategyError) {
      if (strategyError instanceof PipelineAbortedError) throw strategyError;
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
