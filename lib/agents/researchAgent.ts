/**
 * lib/agents/researchAgent.ts
 *
 * THE REACT PATTERN EXPLAINED:
 * Why use a Reason-Act loop instead of a fixed list of searches?
 * 
 * If we hardcode 3 searches (e.g., "Company financials", "Company news", "Company leadership"),
 * we get broad but shallow results. The agent might find out in search #1 that the company
 * just acquired a smaller startup, but because search #2 and #3 are already decided, it will
 * never dig deeper into that acquisition.
 * 
 * By using a ReAct loop, the agent evaluates what it *currently* knows and reasons about what
 * is missing. If it finds an acquisition in iteration 1, it can dynamically decide that iteration 2
 * should be a highly specific search about the financial terms of that exact acquisition. 
 * This creates a compounding, investigative research process that mimics a human analyst.
 */

import Anthropic from "@anthropic-ai/sdk";
import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary, ResearchFinding, ResearchSource } from "@/types/research";
import { extractEntities } from "@/lib/rag/entityExtractor";
import { ingestDocument } from "@/lib/rag/retrieve";
import { addEntities } from "@/lib/db/knowledgeGraph";

let _client: Anthropic | null = null;
function getAnthropicClient(): Anthropic {
  if (!_client) {
    _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }
  return _client;
}

export const EXTRACT_FINDINGS_TOOL: Anthropic.Tool = {
  name: "extract_findings",
  description: "Extracts factual findings from search results.",
  input_schema: {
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
      gaps: {
        type: "array",
        items: { type: "string" },
        description: "Topics we still need to search for but haven't found yet."
      }
    },
    required: ["findings", "gaps"]
  }
};

export class ResearchAgent {
  async run(setup: MeetingSetup, meetingId: string): Promise<ResearchSummary> {
    const client = getAnthropicClient();
    
    // Working Memory
    const findings: ResearchFinding[] = [];
    const sources: ResearchSource[] = [];
    const searchesPerformed: string[] = [];
    let gaps: string[] = [];

    const MAX_ITERATIONS = 6;
    let iteration = 0;

    while (iteration < MAX_ITERATIONS) {
      iteration++;

      // ---------------------------------------------------------
      // 1. REASON: Decide what to search next (or if we are DONE)
      // ---------------------------------------------------------
      const reasonPrompt = `
Given what we know so far about ${setup.counterpartyCompany} for a negotiation about ${setup.meetingTopic}, what is the SINGLE most valuable thing to search for next? 

Have we covered: financial situation, recent news, leadership, competitive pressures, and anything specific to ${setup.meetingTopic}? 

If we have sufficient coverage, respond with exactly 'DONE'. Otherwise, respond with exactly the search query string and nothing else.

Working Memory:
Searches performed: ${JSON.stringify(searchesPerformed)}
Current Findings: ${JSON.stringify(findings, null, 2)}
      `.trim();

      const reasonResponse = await client.messages.create({
        model: "claude-3-5-sonnet-20241022",
        max_tokens: 100,
        temperature: 0,
        messages: [{ role: "user", content: reasonPrompt }]
      });

      const nextQuery = reasonResponse.content
        .filter((b) => b.type === "text")
        .map((b) => (b as { type: "text"; text: string }).text)
        .join("")
        .trim();

      if (nextQuery === "DONE") {
        break;
      }

      searchesPerformed.push(nextQuery);

      // ---------------------------------------------------------
      // 2. ACT: Perform the search
      // ---------------------------------------------------------
      const tavilyResponse = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: process.env.TAVILY_API_KEY,
          query: nextQuery,
          search_depth: "basic",
          max_results: 5,
        }),
      });

      if (!tavilyResponse.ok) {
        console.warn(`[ResearchAgent] Tavily search failed for query: ${nextQuery}`);
        continue;
      }

      const tavilyData = await tavilyResponse.json();
      
      const newSources: ResearchSource[] = (tavilyData.results || []).map((r: Record<string, unknown>) => ({
        id: crypto.randomUUID(),
        title: String(r.title),
        url: String(r.url),
        snippet: String(r.content),
        sourceType: "research"
      }));

      sources.push(...newSources);

      // ---------------------------------------------------------
      // 3. OBSERVE: Extract findings from the new sources
      // ---------------------------------------------------------
      const observePrompt = `
Here are search results for '${nextQuery}':
${JSON.stringify(newSources, null, 2)}

Extract NEW factual findings relevant to the negotiation — only things not already in our findings list. 
Note confidence (high/medium/low) based on source quality. Use the 'id' field from the sources as 'supportingSourceIds'.
Identify any remaining knowledge gaps.

Already known findings (DO NOT DUPLICATE):
${JSON.stringify(findings, null, 2)}
      `.trim();

      const observeResponse = await client.messages.create({
        model: "claude-3-5-sonnet-20241022",
        max_tokens: 1000,
        temperature: 0,
        tools: [EXTRACT_FINDINGS_TOOL],
        tool_choice: { type: "tool", name: "extract_findings" },
        messages: [{ role: "user", content: observePrompt }]
      });

      const toolUseBlock = observeResponse.content.find((block) => block.type === "tool_use");
      if (toolUseBlock && toolUseBlock.type === "tool_use") {
        const input = toolUseBlock.input as Record<string, unknown>;
        if (input.findings && Array.isArray(input.findings)) {
          findings.push(...input.findings);
        }
        if (input.gaps && Array.isArray(input.gaps)) {
          gaps = input.gaps;
        }
      }
    }

    // ---------------------------------------------------------
    // POST-LOOP: Ingest into RAG & Knowledge Graph
    // ---------------------------------------------------------
    const allEntities = [];

    for (const source of sources) {
      // 1. Extract Entities
      try {
        const extracted = await extractEntities(source.snippet, source.id);
        allEntities.push(...extracted);
      } catch (err) {
        console.warn(`[ResearchAgent] Entity extraction failed for source ${source.id}`, err);
      }

      // 2. Ingest Document into Vector Store
      try {
        await ingestDocument(meetingId, source.snippet, {
          sourceId: source.id,
          sourceType: "research",
        });
      } catch (err) {
        console.warn(`[ResearchAgent] RAG ingestion failed for source ${source.id}`, err);
      }
    }

    // 3. Add to Knowledge Graph
    if (allEntities.length > 0) {
      try {
        addEntities(meetingId, allEntities);
      } catch (err) {
        console.warn(`[ResearchAgent] Knowledge Graph insertion failed`, err);
      }
    }

    return {
      sources,
      findings,
      entitiesFound: allEntities,
      gaps
    };
  }
}
