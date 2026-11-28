/**
 * lib/live/cost.ts
 *
 * Estimated cost of one meeting: Claude (measured per call on the server, see
 * lib/observability/usage.ts) plus Deepgram speech-to-text (estimated here from the audio
 * streamed, since Deepgram bills per minute of audio and per channel).
 */

/**
 * Deepgram streaming price in USD per audio minute per channel. The default is Nova-3
 * pay-as-you-go; check https://deepgram.com/pricing and set NEXT_PUBLIC_DEEPGRAM_USD_PER_MINUTE
 * if your plan differs.
 */
export const DEFAULT_DEEPGRAM_USD_PER_MINUTE = 0.0077;

export function deepgramUsdPerMinute(raw: string | undefined = process.env.NEXT_PUBLIC_DEEPGRAM_USD_PER_MINUTE): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_DEEPGRAM_USD_PER_MINUTE;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_DEEPGRAM_USD_PER_MINUTE;
}

/** Deepgram cost of `channelSeconds` (seconds of audio times the number of channels sent). */
export function transcriptionCostUsd(channelSeconds: number, perMinute = deepgramUsdPerMinute()): number {
  return (Math.max(0, channelSeconds || 0) / 60) * perMinute;
}

/** "$0.004" below a cent, "$0.12" otherwise. */
export function formatUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "$0.00";
  if (usd < 0.001) return "<$0.001";
  if (usd < 0.01) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

export interface MeetingCost {
  claudeUsd: number;
  transcriptionUsd: number;
  totalUsd: number;
  /** Share of the Claude spending cap used, 0..1, or null without a cap. */
  capUsed: number | null;
}

export function meetingCost(
  claudeUsd: number,
  channelSeconds: number,
  capUsd: number | null,
  perMinute = deepgramUsdPerMinute()
): MeetingCost {
  const claude = Number.isFinite(claudeUsd) ? Math.max(0, claudeUsd) : 0;
  const transcriptionUsd = transcriptionCostUsd(channelSeconds, perMinute);
  return {
    claudeUsd: claude,
    transcriptionUsd,
    totalUsd: claude + transcriptionUsd,
    capUsed: capUsd && capUsd > 0 ? Math.min(1, claude / capUsd) : null,
  };
}
