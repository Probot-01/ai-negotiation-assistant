import { NextRequest, NextResponse } from "next/server";
// [ANTHROPIC - RESTORE LATER]
// import Anthropic from "@anthropic-ai/sdk";
// [GROQ - TEMPORARY]
import groq from '@/lib/groqClient'
import { retrieveContext } from "@/lib/rag/retrieve";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const { meetingId, query } = await req.json();
    if (!meetingId || !query) {
      return NextResponse.json({ error: "Missing meetingId or query" }, { status: 400 });
    }

    const chunks = await retrieveContext(meetingId, query);
    const ragFormatted = chunks.length > 0 
      ? chunks.map((c, i) => `[Source ${i+1}] ${c.text}`).join('\n\n')
      : "No relevant documents found.";

    // [ANTHROPIC - RESTORE LATER]
    // const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    // const response = await client.messages.create({
    //   model: "claude-3-5-sonnet-20241022",
    //   max_tokens: 1000,
    //   temperature: 0,
    //   system: `...`,
    //   messages: [...]
    // });
    // const answer = response.content[0].type === "text" ? response.content[0].text : "No answer generated.";

    // [GROQ - TEMPORARY]
    const response = await groq.chat.completions.create({
      model: 'llama-3.3-70b-versatile',
      messages: [
        {
          role: 'system',
          content: `You are an expert negotiation assistant. You have been asked a specific question about the negotiation or the background research.\nAnswer the user's question using ONLY the provided background context.\nIf the answer is not in the context, say "I don't have enough information in the research to answer that."\nWhenever you use a fact from the context, include an inline citation formatted exactly as [Source X].`
        },
        {
          role: "user",
          content: `BACKGROUND CONTEXT:\n${ragFormatted}\n\nUSER QUESTION: ${query}`
        }
      ],
      max_tokens: 1000,
      temperature: 0
    });

    const answer = response.choices[0].message.content || "No answer generated.";

    return NextResponse.json({ answer, sources: chunks });
  } catch (error) {
    console.error("[/api/query] Error:", error);
    return NextResponse.json({ error: "Failed to answer query" }, { status: 500 });
  }
}
