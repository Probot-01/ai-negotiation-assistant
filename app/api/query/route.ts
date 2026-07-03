import groq, { groqWithRetry } from '@/lib/groqClient'
import { retrieveContext } from '@/lib/rag/retrieve'

export async function POST(req: Request) {
  const { meetingId, question, transcript } = await req.json()
  console.log('[Query] Using meetingId:', meetingId)
  
  // Get relevant context from RAG
  let ragContext = ''
  try {
    const chunks = await retrieveContext(meetingId, question)
    ragContext = chunks
      .map(c => c.text)
      .join('\n---\n')
  } catch (err) {
    console.error('[Query] RAG retrieval failed:', err)
  }
  
  const response = await groqWithRetry({
    model: 'llama-3.3-70b-versatile',
    messages: [
      {
        role: 'system',
        content: `You are a negotiation assistant answering 
questions during a live meeting. You have access to both 
pre-meeting research and the live transcript so far.
Be concise and specific. Answer in 2-4 sentences max.
Always cite whether your answer comes from research or 
the live transcript.`
      },
      {
        role: 'user',
        content: `LIVE TRANSCRIPT SO FAR:
${transcript || 'No transcript yet'}

PRE-MEETING RESEARCH CONTEXT:
${ragContext || 'No research context available'}

QUESTION: ${question}`
      }
    ],
    max_tokens: 300,
    temperature: 0.2
  })
  
  return Response.json({
    answer: response.choices[0].message.content
  })
}
