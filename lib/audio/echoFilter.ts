/**
 * lib/audio/echoFilter.ts
 *
 * Without headphones the microphone also hears the other side through the speakers, so their
 * words can show up twice: once on the tab channel and again, slightly later, on the mic channel.
 * This drops a mic sentence when nearly all of its words were just said in one tab-channel sentence.
 */
import { normalizeText } from "@/lib/agents/liveChecks";

/** How long a tab-channel sentence can explain a later mic sentence. */
const ECHO_WINDOW_MS = 8000;
/**
 * Share of the mic sentence's words that must appear in one recent tab sentence. High on purpose:
 * echo is near-verbatim, while the user restating their offer ("so, 42k by Friday?") shares far fewer words.
 */
const ECHO_OVERLAP = 0.8;
/** Short mic replies ("yes", "okay", "forty two thousand") are never treated as echo. */
const MIN_WORDS = 4;

export class EchoFilter {
  private recent: { words: Set<string>; at: number }[] = [];

  /** Record a final sentence heard on the tab (their) channel. */
  addRemote(text: string, at: number): void {
    const words = new Set(normalizeText(text).split(" ").filter(Boolean));
    if (words.size) this.recent.push({ words, at });
    this.prune(at);
  }

  /** True when a final mic sentence is most likely their audio leaking into the microphone. */
  isEcho(text: string, at: number): boolean {
    this.prune(at);
    const words = normalizeText(text).split(" ").filter(Boolean);
    if (words.length < MIN_WORDS || this.recent.length === 0) return false;
    return this.recent.some(r => words.filter(w => r.words.has(w)).length / words.length >= ECHO_OVERLAP);
  }

  private prune(now: number): void {
    this.recent = this.recent.filter(r => now - r.at <= ECHO_WINDOW_MS);
  }
}
