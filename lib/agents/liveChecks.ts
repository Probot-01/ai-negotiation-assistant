/**
 * lib/agents/liveChecks.ts
 *
 * Cheap, deterministic checks on the live coach's output: does a quote really appear in
 * the transcript, who said it, and is a new item just a rewording of one already shown.
 */

export interface SpokenTurn {
  speaker: "us" | "them";
  text: string;
  /** Which voice on their side, when several people speak for them. */
  voice?: string;
}

const tokens = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9$%.\u00c0-\uffff]+/g, " ")
    .split(/\s+/)
    // Keep decimal points ("2.5") but drop sentence periods.
    .map(w => w.replace(/^\.+|\.+$/g, ""))
    .filter(Boolean);

export const normalizeText = (s: string): string => tokens(s).join(" ");

/** Joins consecutive turns by the same speaker, since speech-to-text splits one utterance into several segments. */
function speakerRuns(turns: SpokenTurn[]): SpokenTurn[] {
  const runs: SpokenTurn[] = [];
  for (const t of turns) {
    const last = runs[runs.length - 1];
    if (last && last.speaker === t.speaker && last.voice === t.voice) last.text += " " + t.text;
    else runs.push({ speaker: t.speaker, text: t.text, ...(t.voice !== undefined ? { voice: t.voice } : {}) });
  }
  return runs;
}

/**
 * Finds the turn a quote came from. Exact match after normalization, or, for quotes of four
 * words or more, at least 85% of the quote's words present in one turn (tolerates small
 * transcription or paraphrase differences). Searches newest first. Returns null if not found.
 */
export function findQuoteSpeaker(turns: SpokenTurn[], quote: string | undefined): SpokenTurn | null {
  const q = tokens(quote ?? "");
  if (q.length < 2) return null;
  const qText = q.join(" ");
  const runs = speakerRuns(turns);
  for (let i = runs.length - 1; i >= 0; i--) {
    const runTokens = tokens(runs[i].text);
    if (` ${runTokens.join(" ")} `.includes(` ${qText} `)) return runs[i];
    if (q.length >= 4) {
      const set = new Set(runTokens);
      const hits = q.filter(w => set.has(w)).length;
      if (hits / q.length >= 0.85) return runs[i];
    }
  }
  return null;
}

/** True when two short texts say essentially the same thing (word-set Jaccard similarity). */
export function isNearDuplicate(a: string, b: string, threshold = 0.6): boolean {
  const A = new Set(tokens(a));
  const B = new Set(tokens(b));
  if (A.size === 0 || B.size === 0) return false;
  let shared = 0;
  A.forEach(w => { if (B.has(w)) shared++; });
  return shared / (A.size + B.size - shared) >= threshold;
}
