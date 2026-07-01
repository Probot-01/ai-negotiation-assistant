import { groqWithRetry } from '@/lib/groqClient'
import { ingestDocument } from '@/lib/rag/retrieve'
import { MeetingSetup, ResearchSummary } from '@/types/meeting'

export class ResearchAgent {
  async run(setup: MeetingSetup, meetingId: string): Promise<ResearchSummary> {
    console.log('[ResearchAgent] Starting for:', setup.counterpartyCompany)
    
    // Step 1 — Run 3 fixed Tavily searches
    const queries = [
      `${setup.counterpartyCompany} latest news 2024 2025`,
      `${setup.counterpartyCompany} financial results business strategy`,
      `${setup.counterpartyCompany} ${setup.meetingTopic}`,
    ]
    
    const allSources: any[] = []
    
    for (const query of queries) {
      try {
        console.log('[ResearchAgent] Searching:', query)
        
        const res = await fetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_key: process.env.TAVILY_API_KEY,
            query,
            search_depth: 'basic',
            max_results: 4
          })
        })
        
        if (!res.ok) {
          const errText = await res.text()
          console.error('[ResearchAgent] Tavily error:', res.status, errText)
          continue
        }
        
        const data = await res.json()
        console.log('[ResearchAgent] Tavily returned', data.results?.length, 'results')
        
        if (data.results) {
          allSources.push(...data.results.map((r: any) => ({
            id: crypto.randomUUID(),
            title: r.title,
            url: r.url,
            snippet: r.content || r.snippet || '',
            sourceType: 'news' as const
          })))
        }
        
        // Small delay between searches to avoid rate limits
        await new Promise(r => setTimeout(r, 500))
        
      } catch (err) {
        console.error('[ResearchAgent] Search failed for query:', query, err)
      }
    }
    
    console.log('[ResearchAgent] Total sources collected:', allSources.length)
    
    if (allSources.length === 0) {
      throw new Error('All Tavily searches failed — check TAVILY_API_KEY')
    }
    
    // Step 2 — Ingest sources into vector store
    try {
      const combinedText = allSources
        .map(s => `${s.title}\n${s.snippet}`)
        .join('\n\n')
      
      await ingestDocument(meetingId, combinedText, {
        sourceId: crypto.randomUUID(),
        sourceType: 'research',
        sourceDate: new Date().toISOString()
      })
      console.log('[ResearchAgent] Ingested into vector store')
    } catch (err) {
      console.error('[ResearchAgent] Ingest failed (non-fatal):', err)
      // Don't throw — research can still work without RAG storage
    }
    
    // Step 3 — Extract findings with Groq
    let findings = []
    try {
      console.log('[ResearchAgent] Calling Groq for findings extraction...')
      
      const sourcesText = allSources
        .map(s => `SOURCE: ${s.title}\nURL: ${s.url}\nCONTENT: ${s.snippet}`)
        .join('\n---\n')
      
      const response = await groqWithRetry({
        model: 'llama-3.3-70b-versatile',
        messages: [
          {
            role: 'system',
            content: `You extract key facts from business research sources. 
Return ONLY a JSON array, no markdown, no explanation.
Each item: { "claim": "specific fact", "confidence": "high"|"medium"|"low" }`
          },
          {
            role: 'user',
            content: `Extract the 5 most important facts about 
${setup.counterpartyCompany} relevant to a negotiation about 
${setup.meetingTopic}.\n\nSOURCES:\n${sourcesText}`
          }
        ],
        max_tokens: 1000,
        temperature: 0.1,
        response_format: { type: 'json_object' }
      })
      
      const raw = response.choices[0].message.content || '[]'
      console.log('[ResearchAgent] Groq raw response:', raw.substring(0, 200))
      
      // Handle both array and object responses
      const parsed = JSON.parse(raw)
      findings = Array.isArray(parsed) ? parsed : (parsed.findings || parsed.facts || [])
      console.log('[ResearchAgent] Findings extracted:', findings.length)
      
    } catch (err) {
      console.error('[ResearchAgent] Groq findings extraction failed:', err)
      // Non-fatal — return sources without findings
    }
    
    return {
      sources: allSources,
      findings: findings.map((f: any) => ({
        claim: f.claim || f.fact || String(f),
        supportingSourceIds: [],
        confidence: f.confidence || 'medium'
      })),
      entitiesFound: [],
      gaps: []
    }
  }
}
