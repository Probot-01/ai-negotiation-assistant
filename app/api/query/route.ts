import { NextResponse } from 'next/server'
import { FAST_MODEL, generateText, isRateLimitError } from '@/lib/llm'
import { retrieveContext } from '@/lib/rag/retrieve'
import { QueryPayloadSchema } from '@/lib/validation/schemas'
import { logger } from '@/lib/observability/logger'
import { UsageCapError, withMeeting } from '@/lib/observability/usage'
import { UNTRUSTED_DATA_RULES, fenceUntrusted } from '@/lib/prompts/untrusted'

/** Only the most recent part of a long transcript is sent with each question. */
const MAX_TRANSCRIPT_CHARS = 60_000

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const parsed = QueryPayloadSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid payload' },
      { status: 400 }
    )
  }
  const { meetingId, question } = parsed.data
  const transcript = (parsed.data.transcript ?? '').slice(-MAX_TRANSCRIPT_CHARS)

  return withMeeting(meetingId, async () => {
    // Get relevant context from RAG
    let ragContext = ''
    try {
      const chunks = await retrieveContext(meetingId, question)
      // Research snippets and uploaded documents are untrusted: fence them as data.
      ragContext = chunks
        .map(c => fenceUntrusted(c.text, { type: c.metadata?.sourceType }))
        .join('\n\n')
    } catch (err) {
      logger.warn('query.rag_failed', { meetingId, error: err })
    }

    try {
      const answer = await generateText({
        label: 'Query',
        model: FAST_MODEL,
        effort: 'low',
        maxTokens: 2000,
        system: `You are a negotiation assistant answering
questions during a live meeting. You have access to both
pre-meeting research and the live transcript so far.
Be concise and specific. Answer in 2-4 sentences max.
Always cite whether your answer comes from research or
the live transcript.

${UNTRUSTED_DATA_RULES}`,
        prompt: `LIVE TRANSCRIPT SO FAR:
${transcript || 'No transcript yet'}

PRE-MEETING RESEARCH CONTEXT:
${ragContext || 'No research context available'}

QUESTION: ${question}`
      })

      return NextResponse.json({ answer })
    } catch (err) {
      if (err instanceof UsageCapError) {
        return NextResponse.json({ error: err.message }, { status: 402 })
      }
      if (isRateLimitError(err)) {
        return NextResponse.json({ error: 'Claude is busy right now. Try again in a few seconds.' }, { status: 429 })
      }
      logger.error('query.failed', { meetingId, error: err })
      return NextResponse.json({ error: 'Could not answer that question. Try again.' }, { status: 500 })
    }
  })
}
