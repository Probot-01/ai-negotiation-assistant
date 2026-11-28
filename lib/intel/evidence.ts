/**
 * lib/intel/evidence.ts
 *
 * Checks that the quotes Claude gives as evidence really appear in the text it was given.
 * Claude is told to quote exactly; this catches the times it paraphrases or invents.
 */

/** Lower case, letters and digits only, single spaces: survives punctuation and case slips. */
export function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’“”]/g, "'")
    .replace(/[^a-z0-9À-ɏऀ-ॿ']+/g, " ")
    .replace(/'/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Speaker labels the transcript adds ("Me:", "Counterparty (Priya):") that a quote may include or leave out. */
const LABEL = /^\s*(me|us|them|counterparty)(\s*\([^)]*\))?\s*:\s*/i;

/**
 * True when the quote is found in the corpus. A quote with "..." in it is checked piece by
 * piece; pieces under three words are too generic to prove anything and are skipped, but
 * at least one piece must be checkable.
 */
export function quoteFound(quote: string, normalizedCorpus: string): boolean {
  const pieces = quote
    .replace(LABEL, "")
    .split(/\.{3,}|…|\[\.\.\.\]/)
    .map(normalizeForMatch)
    .filter(Boolean);
  const checkable = pieces.filter((p) => p.split(" ").length >= 3);
  if (checkable.length === 0) {
    // A one- or two-word quote ("42k", "Friday") can only be checked as a whole word match.
    const only = pieces.join(" ");
    return only.length > 0 && ` ${normalizedCorpus} `.includes(` ${only} `);
  }
  return checkable.every((p) => normalizedCorpus.includes(p));
}

/** Corpus text per evidence source, normalized once per report. */
export class EvidenceChecker {
  private readonly corpora = new Map<string, string>();

  constructor(sources: Record<string, string>) {
    for (const [source, text] of Object.entries(sources)) this.corpora.set(source, normalizeForMatch(text));
  }

  /** Found in the named source's text, or (when the model picked the wrong source) in any of them. */
  check(source: string, quote: string): boolean {
    if (!quote.trim()) return false;
    const own = this.corpora.get(source);
    if (own !== undefined && quoteFound(quote, own)) return true;
    for (const [name, corpus] of Array.from(this.corpora.entries())) {
      if (name !== source && quoteFound(quote, corpus)) return true;
    }
    return false;
  }
}
