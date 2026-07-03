// [ANTHROPIC - RESTORE LATER]
// import Anthropic from "@anthropic-ai/sdk";
// [GROQ - TEMPORARY]
import groq, { groqWithRetry } from '@/lib/groqClient'
import type { Commitment } from "@/types/commitment";

export interface Turn {
  speaker: 'us' | 'them';
  text: string;
  timestamp: number;
}

export class ConversationState {
  public recentTurns: Turn[] = [];
  public compressedSummary: string = "";
  public commitments: Commitment[] = [];

  // [ANTHROPIC - RESTORE LATER]
  // private client: Anthropic;
  private readonly MAX_WORDS_BEFORE_COMPRESSION = 750;

  constructor() {
    // [ANTHROPIC - RESTORE LATER]
    // this.client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }

  /**
   * Appends a new transcript segment to the recent turns.
   */
  addTranscriptSegment(speaker: 'us' | 'them', text: string): void {
    this.recentTurns.push({
      speaker,
      text,
      timestamp: Date.now()
    });
  }

  private countWords(turns: Turn[]): number {
    return turns.reduce((acc, turn) => acc + turn.text.trim().split(/\s+/).length, 0);
  }

  /**
   * Called when recentTurns exceeds ~750 words.
   * Compresses the oldest portion of the conversation into the running summary.
   */
  async compress(): Promise<void> {
    if (this.countWords(this.recentTurns) <= this.MAX_WORDS_BEFORE_COMPRESSION) {
      return;
    }

    // Take the oldest half of the turns to compress
    const turnsToCompressCount = Math.floor(this.recentTurns.length / 2);
    if (turnsToCompressCount === 0) return;

    const turnsToCompress = this.recentTurns.slice(0, turnsToCompressCount);
    const oldSegment = turnsToCompress.map(t => `${t.speaker.toUpperCase()}: ${t.text}`).join('\n');

    const prompt = `Compress this conversation segment into a dense summary. PRESERVE: specific commitments made, numbers/figures mentioned, deadlines, overall direction. Discard small talk and repetition. 
    
Existing summary: 
${this.compressedSummary || "None"}

New segment: 
${oldSegment}

Return updated combined summary.`;

    try {
      // [ANTHROPIC - RESTORE LATER]
      // const response = await this.client.messages.create({
      //   model: "claude-3-5-sonnet-20241022",
      //   max_tokens: 1000,
      //   temperature: 0,
      //   messages: [{ role: "user", content: prompt }]
      // });
      //
      // const newSummary = response.content
      //   .filter((b) => b.type === "text")
      //   .map((b) => (b as { type: "text"; text: string }).text)
      //   .join("")
      //   .trim();

      // [GROQ - TEMPORARY] with retry
      const response = await groqWithRetry({
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 1000,
        temperature: 0
      });
      const newSummary = (response.choices[0].message.content || "").trim();

      this.compressedSummary = newSummary;
      // Remove the compressed portion from recentTurns
      this.recentTurns = this.recentTurns.slice(turnsToCompressCount);
    } catch (error) {
      console.error("[ConversationState] Compression failed:", error);
      // If compression fails, we retain the turns to avoid dropping context.
    }
  }

  /**
   * Returns the compressed summary and recent turns as a single string,
   * ready for prompt injection into the Live Monitor Agent.
   */
  getFullContext(): string {
    const recentFormatted = this.recentTurns.map(t => `${t.speaker.toUpperCase()}: ${t.text}`).join('\n');
    return `[COMPRESSED HISTORY SUMMARY]
${this.compressedSummary || "No previous history."}

[RECENT CONVERSATION TRANSCRIPT]
${recentFormatted || "No recent conversation."}`;
  }

  /**
   * Lightweight regex-based extraction of capitalized words from recentTurns.
   * Used to query the knowledge graph quickly without a Claude call.
   */
  extractMentionedNames(): string[] {
    const names = new Set<string>();
    // Matches capitalized words or sequences of capitalized words (e.g., "John", "Tata Motors", "Q3")
    const capitalizedWordRegex = /\b[A-Z][a-zA-Z0-9]+(?:\s+[A-Z][a-zA-Z0-9]+)*\b/g;

    for (const turn of this.recentTurns) {
      let match;
      while ((match = capitalizedWordRegex.exec(turn.text)) !== null) {
        const name = match[0].trim();
        // Ignore very short uppercase acronyms like "A" or "I"
        if (name.length > 1) {
          names.add(name);
        }
      }
    }
    
    return Array.from(names);
  }
}
