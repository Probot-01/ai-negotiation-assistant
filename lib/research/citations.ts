/**
 * lib/research/citations.ts
 *
 * Short reference labels for prompts and the citation markers the strategy
 * brief uses. Pure functions, safe to import from client components.
 *
 * Sources are shown to the model as S1, S2, ... and findings as F1, F2, ...
 * The brief cites findings inline as [F2] or [F2, F5]; the UI turns those
 * markers into links to the findings' sources.
 */

/** "S3" for index 2. */
export function sourceLabel(index: number): string {
  return `S${index + 1}`;
}

/** "F3" for index 2. */
export function findingLabel(index: number): string {
  return `F${index + 1}`;
}

/**
 * Maps the model's source labels (e.g. ["S1", "S4"]) back to source ids,
 * dropping labels that do not exist and duplicates.
 */
export function resolveSourceLabels(labels: string[], sourceIds: string[]): string[] {
  const ids: string[] = [];
  for (const label of labels) {
    const match = /^S(\d+)$/i.exec(label.trim());
    if (!match) continue;
    const id = sourceIds[Number(match[1]) - 1];
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

export type CitedSegment =
  | { type: "text"; text: string }
  | { type: "cite"; findingIndexes: number[] };

const CITATION = /\[\s*F\d+(?:\s*,\s*F\d+)*\s*\]/gi;

/**
 * Splits text into plain runs and citation markers. Finding numbers are
 * returned 0-based; numbers outside 1..findingCount are dropped, and a marker
 * left with no valid numbers is removed from the text.
 */
export function parseCitations(text: string, findingCount: number): CitedSegment[] {
  const segments: CitedSegment[] = [];
  let last = 0;
  const pattern = new RegExp(CITATION.source, "gi");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const start = match.index;
    if (start > last) segments.push({ type: "text", text: text.slice(last, start) });
    const indexes = (match[0].match(/\d+/g) ?? [])
      .map((n) => Number(n) - 1)
      .filter((i, pos, all) => i >= 0 && i < findingCount && all.indexOf(i) === pos);
    if (indexes.length > 0) segments.push({ type: "cite", findingIndexes: indexes });
    last = start + match[0].length;
  }
  if (last < text.length) segments.push({ type: "text", text: text.slice(last) });
  return segments;
}

/** Removes citation markers, for places that show plain text (e.g. the cheat sheet). */
export function stripCitations(text: string): string {
  return text.replace(CITATION, "").replace(/\s+([.,;:])/g, "$1").replace(/\s{2,}/g, " ").trim();
}
