/**
 * lib/research/tavily.ts
 *
 * Builds the research plan for a meeting and runs it against Tavily in
 * parallel. Each query has a topic so its sources are labelled and the
 * model knows which areas came back empty.
 */

import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSource, SourceType } from "@/types/research";

export type ResearchTopic =
  | "recent_news"
  | "financials"
  | "pricing"
  | "hiring"
  | "contact"
  | "meeting_topic";

export interface ResearchQuery {
  topic: ResearchTopic;
  /** Human-readable label, used for gaps ("No recent news found"). */
  label: string;
  query: string;
  sourceType: SourceType;
  /** Restrict to news from the last N days. */
  newsDays?: number;
  maxResults: number;
}

export interface TopicSource extends ResearchSource {
  topic: ResearchTopic;
}

const SEARCH_TIMEOUT_MS = 15_000;
/** Long enough for the model to see the substance of a page, short enough to keep prompts lean. */
const MAX_SNIPPET_CHARS = 1_200;

/** The searches we run for every meeting. The contact search is skipped when no contact is named. */
export function buildResearchQueries(setup: MeetingSetup): ResearchQuery[] {
  const company = setup.counterpartyCompany.trim();
  const contact = setup.counterpartyContact.trim();
  const queries: ResearchQuery[] = [
    { topic: "recent_news", label: "Recent news (last 90 days)", query: `${company} news`, sourceType: "news", newsDays: 90, maxResults: 5 },
    { topic: "financials", label: "Financial health and funding", query: `${company} revenue funding financial results`, sourceType: "filing", maxResults: 4 },
    { topic: "pricing", label: "Pricing and commercial terms", query: `${company} pricing plans`, sourceType: "other", maxResults: 3 },
    { topic: "hiring", label: "Hiring and team changes", query: `${company} hiring jobs layoffs`, sourceType: "job_posting", maxResults: 3 },
    { topic: "meeting_topic", label: `Market context for ${setup.meetingTopic}`, query: `${company} ${setup.meetingTopic}`, sourceType: "other", maxResults: 4 },
  ];
  if (contact) {
    const role = setup.counterpartyRole.trim();
    queries.splice(1, 0, {
      topic: "contact",
      label: `Background on ${contact}`,
      query: `"${contact}" ${role} ${company}`.replace(/\s+/g, " ").trim(),
      sourceType: "social",
      maxResults: 3,
    });
  }
  return queries;
}

interface TavilyResult {
  title?: string;
  url?: string;
  content?: string;
  published_date?: string;
}

async function runQuery(q: ResearchQuery, apiKey: string): Promise<TopicSource[]> {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      query: q.query,
      search_depth: "basic",
      max_results: q.maxResults,
      ...(q.newsDays ? { topic: "news", days: q.newsDays } : {}),
    }),
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Tavily ${res.status} for "${q.label}"`);
  }
  const data = (await res.json()) as { results?: TavilyResult[] };
  return (data.results ?? [])
    .filter((r) => r.url && (r.content ?? "").trim().length > 0)
    .map((r) => ({
      id: crypto.randomUUID(),
      title: (r.title || r.url || "Untitled").trim(),
      url: r.url!,
      snippet: (r.content ?? "").trim().slice(0, MAX_SNIPPET_CHARS),
      ...(r.published_date ? { publishedDate: r.published_date } : {}),
      sourceType: q.sourceType,
      topic: q.topic,
    }));
}

/** Keeps the first source for each URL (ignoring protocol, www, trailing slash and query string). */
export function dedupeSources<T extends ResearchSource>(sources: T[]): T[] {
  const seen = new Set<string>();
  return sources.filter((s) => {
    let key = s.url;
    try {
      const u = new URL(s.url);
      key = `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/$/, "")}`.toLowerCase();
    } catch {
      /* keep the raw URL as the key */
    }
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface SearchOutcome {
  sources: TopicSource[];
  /** Labels of searches that failed or returned nothing. */
  emptyTopics: string[];
}

/** Runs every query in parallel. One failed search never fails the whole run. */
export async function searchAll(queries: ResearchQuery[]): Promise<SearchOutcome> {
  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) {
    throw new Error("TAVILY_API_KEY is not set");
  }
  const settled = await Promise.allSettled(queries.map((q) => runQuery(q, apiKey)));
  const emptyTopics: string[] = [];
  const sources: TopicSource[] = [];
  settled.forEach((result, i) => {
    if (result.status === "rejected") {
      console.error("[Research] Search failed:", queries[i].label, result.reason);
      emptyTopics.push(queries[i].label);
    } else if (result.value.length === 0) {
      emptyTopics.push(queries[i].label);
    } else {
      sources.push(...result.value);
    }
  });
  return { sources: dedupeSources(sources), emptyTopics };
}
