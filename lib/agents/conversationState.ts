import { FAST_MODEL, generateText } from "@/lib/llm";
import type { Commitment } from "@/types/commitment";

export interface Turn {
  speaker: 'us' | 'them';
  text: string;
  timestamp: number;
  /** Which voice on their side said it (several people can speak for them). */
  voice?: string;
}

export class ConversationState {
  public recentTurns: Turn[] = [];
  public compressedSummary: string = "";
  public commitments: Commitment[] = [];
  /** Names the user gave to voices on their side, e.g. { "2": "Priya (CFO)" }. */
  public speakerNames: Record<string, string> = {};
  /** The part each named voice plays in the deal ("decision maker", "blocker", ...). */
  public speakerRoles: Record<string, string> = {};

  private readonly MAX_WORDS_BEFORE_COMPRESSION = 750;

  /**
   * Appends a new transcript segment to the recent turns.
   */
  addTranscriptSegment(speaker: 'us' | 'them', text: string, voice?: string): void {
    this.recentTurns.push({
      speaker,
      text,
      timestamp: Date.now(),
      ...(voice !== undefined ? { voice } : {}),
    });
  }

  /**
   * Mic-only capture labels one diarized voice as us and the rest as them. When the user says a
   * different voice is them, moves the stored turns over: `fromVoice` (us until now) becomes a
   * voice on their side and `toVoice` becomes us. The compressed summary can't be relabeled.
   */
  relabelUs(fromVoice: string, toVoice: string): void {
    if (fromVoice === toVoice) return;
    this.recentTurns = this.recentTurns.map(turn => {
      const voice = turn.speaker === 'us' ? fromVoice : turn.voice;
      if (voice === undefined) return turn;
      const { text, timestamp } = turn;
      return voice === toVoice ? { speaker: 'us', text, timestamp } : { speaker: 'them', text, timestamp, voice };
    });
  }

  /** "US: ..." or "THEM: ...", with the person's name when the user gave one: "THEM (Priya, CFO): ...". */
  formatTurn(turn: Pick<Turn, 'speaker' | 'text' | 'voice'>): string {
    const name = turn.speaker === 'them' && turn.voice !== undefined ? this.speakerNames[turn.voice] : undefined;
    return `${turn.speaker.toUpperCase()}${name ? ` (${name})` : ''}: ${turn.text}`;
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
    const oldSegment = turnsToCompress.map(t => this.formatTurn(t)).join('\n');

    const prompt = `Compress this conversation segment into a dense summary. PRESERVE: specific commitments made, numbers/figures mentioned, deadlines, overall direction. Discard small talk and repetition. 
    
Existing summary: 
${this.compressedSummary || "None"}

New segment: 
${oldSegment}

Return updated combined summary.`;

    try {
      const newSummary = await generateText({
        label: "ConversationState",
        model: FAST_MODEL,
        effort: "low",
        prompt,
      });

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
    const recentFormatted = this.recentTurns.map(t => this.formatTurn(t)).join('\n');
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
