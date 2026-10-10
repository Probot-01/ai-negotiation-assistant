/**
 * lib/agents/walkAwayTripwire.ts
 *
 * Instant, deterministic walk-away check that runs on every transcript update, without waiting
 * for the AI. It reads the money limit out of the walk-away condition once ("won't go below $40k",
 * "max budget 12 lakh") and compares any amount the other side says against it. Anything it can't
 * parse is left to the AI's walk-away check, which still runs on every analysis.
 */

export interface WalkAwayLimit {
  amount: number;
  /** "min": their offer must stay at or above the amount (we're selling). "max": at or below it (we're buying). */
  direction: "min" | "max";
  /** The limit as the user wrote it, for messages. */
  label: string;
}

export interface TripwireHit {
  level: "approaching" | "crossed";
  amount: number;
  /** The amount as it was said, e.g. "$35k". */
  said: string;
}

/** Within this fraction of the limit (on the safe side) counts as approaching. */
const APPROACH_MARGIN = 0.1;
/** Amounts further than this factor from the limit are about something else (seats, years, a different price). */
const PLAUSIBLE_FACTOR = 4;

const MULTIPLIERS: Record<string, number> = {
  k: 1e3,
  thousand: 1e3,
  lakh: 1e5,
  lakhs: 1e5,
  lac: 1e5,
  lacs: 1e5,
  l: 1e5,
  cr: 1e7,
  crore: 1e7,
  crores: 1e7,
  m: 1e6,
  mn: 1e6,
  million: 1e6,
  millions: 1e6,
  b: 1e9,
  bn: 1e9,
  billion: 1e9,
};

const CURRENCY = "(?:\\$|₹|€|£|rs\\.?|inr|usd|eur|gbp)";
const AMOUNT_RE = new RegExp(
  `(${CURRENCY}\\s*)?(\\d{1,3}(?:,\\d{2,3})+|\\d+(?:\\.\\d+)?)(?:\\s*(k|thousand|lakhs?|lacs?|l|crores?|cr|million|millions|mn|m|billion|bn|b)\\b)?(\\s*${CURRENCY})?(\\s*%|\\s+(?:percent|per\\s*cent|years?|months?|weeks?|days?|hours?|seats?|users?|licen[cs]es?|units?|people|employees|pieces?)\\b)?`,
  "gi"
);

interface ParsedAmount {
  value: number;
  text: string;
  hasMoneyMarker: boolean;
}

/** Every amount in the text that isn't a percentage, a duration or a count of things. */
export function parseAmounts(text: string): ParsedAmount[] {
  const out: ParsedAmount[] = [];
  for (const m of Array.from(text.matchAll(AMOUNT_RE))) {
    const [full, pre, digits, unit, post, trailer] = m;
    if (trailer) continue;
    const base = Number(digits.replace(/,/g, ""));
    if (!Number.isFinite(base)) continue;
    const mult = unit ? MULTIPLIERS[unit.toLowerCase()] ?? 1 : 1;
    out.push({ value: base * mult, text: full.trim(), hasMoneyMarker: Boolean(pre || post || unit) });
  }
  return out;
}

/** Reads a money limit from the walk-away condition. Null if there isn't exactly one clear amount. */
export function parseWalkAwayLimit(condition: string): WalkAwayLimit | null {
  if (!condition?.trim()) return null;
  const amounts = parseAmounts(condition).filter(a => a.hasMoneyMarker || a.value >= 1000);
  if (amounts.length !== 1) return null;
  const c = condition.toLowerCase();
  const max = /\b(above|over|more than|higher than|exceed|exceeds|exceeding|maximum|max|at most|up to|cap|ceiling|budget|pay more|spend more)\b/.test(c);
  const min = /\b(below|under|less than|lower than|minimum|min|at least|floor|no less|go lower|accept less)\b/.test(c);
  // "won't pay more than" → max; "won't go below" → min. Ambiguous or neither: leave it to the AI.
  if (max === min) return null;
  return { amount: amounts[0].value, direction: max ? "max" : "min", label: amounts[0].text };
}

/** Checks something the other side said against the limit. Returns the worst hit, or null. */
export function checkTripwire(limit: WalkAwayLimit, text: string): TripwireHit | null {
  let worst: TripwireHit | null = null;
  for (const a of parseAmounts(text)) {
    if (a.value < limit.amount / PLAUSIBLE_FACTOR || a.value > limit.amount * PLAUSIBLE_FACTOR) continue;
    let level: TripwireHit["level"] | null = null;
    if (limit.direction === "min") {
      if (a.value < limit.amount) level = "crossed";
      else if (a.value <= limit.amount * (1 + APPROACH_MARGIN)) level = "approaching";
    } else {
      if (a.value > limit.amount) level = "crossed";
      else if (a.value >= limit.amount * (1 - APPROACH_MARGIN)) level = "approaching";
    }
    if (!level) continue;
    if (!worst || (level === "crossed" && worst.level !== "crossed")) worst = { level, amount: a.value, said: a.text };
  }
  return worst;
}
