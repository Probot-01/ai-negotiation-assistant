import { SMART_MODEL, generateJson } from '@/lib/llm'
import { ingestDocument } from '@/lib/rag/retrieve'
import { UNTRUSTED_DATA_RULES, fenceUntrusted } from '@/lib/prompts/untrusted'
import { buildResearchQueries, searchAll, type TopicSource } from '@/lib/research/tavily'
import { resolveSourceLabels, sourceLabel } from '@/lib/research/citations'
import type { MeetingSetup } from '@/types/meeting'
import type { ResearchFinding, ResearchSource, ResearchSummary } from '@/types/research'

const MAX_FINDINGS = 10

const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          claim: { type: 'string' },
          sources: { type: 'array', items: { type: 'string' }, description: 'Labels of the sources that state this, e.g. ["S2"]' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] }
        },
        required: ['claim', 'sources', 'confidence'],
        additionalProperties: false
      }
    },
    gaps: { type: 'array', items: { type: 'string' } }
  },
  required: ['findings', 'gaps'],
  additionalProperties: false
}

const SYSTEM_PROMPT = `You are a research analyst preparing someone for a business negotiation. You extract specific, verifiable facts from the sources provided and nothing else.

Rules:
- Every finding must be stated in at least one of the sources, and must list the labels of those sources (e.g. ["S2", "S5"]). Never state a fact no source supports.
- Prefer facts that change negotiating power: budget and financial pressure, funding, layoffs or hiring, leadership changes, pricing, competitors, deadlines, strategic priorities, and anything about the named contact.
- confidence: high when several credible or recent sources agree; medium for a single credible source; low for old, vague or promotional sources.
- gaps: name the areas a negotiator would want covered that the sources say nothing useful about.

${UNTRUSTED_DATA_RULES}`

export function buildFindingsPrompt(setup: MeetingSetup, sources: TopicSource[], emptyTopics: string[]): string {
  const blocks = sources
    .map((s, i) => fenceUntrusted(s.snippet, {
      id: sourceLabel(i),
      topic: s.topic,
      title: s.title,
      url: s.url,
      published: s.publishedDate,
    }))
    .join('\n\n')

  return `Meeting: ${setup.userCompany} is negotiating with ${setup.counterpartyCompany}${setup.counterpartyContact ? ` (contact: ${setup.counterpartyContact}, ${setup.counterpartyRole})` : ''} about "${setup.meetingTopic}".

Extract up to ${MAX_FINDINGS} of the most negotiation-relevant facts about ${setup.counterpartyCompany}${setup.counterpartyContact ? ` and ${setup.counterpartyContact}` : ''}, most important first.
${emptyTopics.length ? `\nThese searches returned nothing, so list them as gaps unless other sources cover them: ${emptyTopics.join('; ')}.\n` : ''}
SOURCES:
${blocks}`
}

/** Maps model output onto real source ids, dropping findings that cite no real source. */
export function toFindings(
  raw: { claim: string; sources: string[]; confidence: ResearchFinding['confidence'] }[],
  sources: ResearchSource[]
): ResearchFinding[] {
  const ids = sources.map(s => s.id)
  return raw
    .map(f => ({
      claim: f.claim.trim(),
      supportingSourceIds: resolveSourceLabels(f.sources, ids),
      confidence: f.confidence,
    }))
    .filter(f => f.claim.length > 0 && f.supportingSourceIds.length > 0)
    .slice(0, MAX_FINDINGS)
}

export class ResearchAgent {
  async run(setup: MeetingSetup, meetingId: string): Promise<ResearchSummary> {
    // Step 1: all searches in parallel
    const { sources: topicSources, emptyTopics } = await searchAll(buildResearchQueries(setup))

    if (topicSources.length === 0) {
      throw new Error('All web searches failed or returned nothing — check TAVILY_API_KEY')
    }

    const sources: ResearchSource[] = topicSources.map(s => ({
      id: s.id,
      title: s.title,
      url: s.url,
      snippet: s.snippet,
      ...(s.publishedDate ? { publishedDate: s.publishedDate } : {}),
      sourceType: s.sourceType,
    }))

    // Step 2 and 3 run together: index each source for live retrieval while Claude extracts findings.
    const ingest = Promise.allSettled(
      sources.map(s => ingestDocument(meetingId, `${s.title}\n${s.snippet}`, {
        sourceId: s.id,
        sourceType: 'research',
        sourceDate: s.publishedDate ?? new Date().toISOString(),
      }))
    ).then(results => {
      const failed = results.filter(r => r.status === 'rejected').length
      if (failed > 0) console.error(`[ResearchAgent] ${failed}/${results.length} sources failed to index (non-fatal)`)
    })

    let findings: ResearchFinding[] = []
    let gaps: string[] = [...emptyTopics]
    try {
      const result = await generateJson<{
        findings: { claim: string; sources: string[]; confidence: ResearchFinding['confidence'] }[]
        gaps: string[]
      }>({
        label: 'ResearchAgent',
        model: SMART_MODEL,
        effort: 'low',
        system: SYSTEM_PROMPT,
        prompt: buildFindingsPrompt(setup, topicSources, emptyTopics),
        schema: FINDINGS_SCHEMA,
      })
      findings = toFindings(result.findings, sources)
      gaps = Array.from(new Set([...result.gaps, ...emptyTopics].map(g => g.trim()).filter(Boolean)))
    } catch (err) {
      console.error('[ResearchAgent] Findings extraction failed:', err)
      gaps.push('Key facts could not be extracted from the sources; read them directly below.')
    }

    await ingest

    return { sources, findings, entitiesFound: [], gaps }
  }
}
