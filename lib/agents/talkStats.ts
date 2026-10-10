/**
 * lib/agents/talkStats.ts
 *
 * Talk share and questions asked, from the transcript. Shared by the live talk-time strip
 * and the post-meeting coaching score.
 */

export interface SpokenLine {
  speaker: "us" | "them";
  text: string;
}

export interface TalkStats {
  /** Our share of words spoken, 0 to 1. */
  usShare: number;
  /** Total words spoken. */
  total: number;
  /** Questions we asked. */
  questions: number;
  /** Of those, open questions (what, how, why, tell me...). */
  openQuestions: number;
  /** We've had at least 65% of the last ~400 words. */
  dominating: boolean;
}

/** Talk share above this, over the recent window, triggers the nudge. */
const DOMINATING_SHARE = 0.65;
/** The nudge looks at roughly the last this-many words, so it reflects the current stretch. */
const RECENT_WINDOW_WORDS = 400;
/** No nudge until the window has at least this many words. */
const MIN_WORDS_FOR_NUDGE = 200;

const OPEN_QUESTION = /^(what|how|why|tell me|walk me|describe|help me understand|could you (tell|walk|explain|describe|share)|can you (tell|walk|explain|describe|share)|in what way)\b/i;

const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

export function computeTalkStats(lines: SpokenLine[]): TalkStats {
  let usWords = 0;
  let themWords = 0;
  let questions = 0;
  let openQuestions = 0;
  for (const line of lines) {
    const n = wordCount(line.text);
    if (line.speaker === "us") {
      usWords += n;
      const sentences = line.text.match(/[^.?!]+[?]/g) ?? [];
      questions += sentences.length;
      openQuestions += sentences.filter(q => OPEN_QUESTION.test(q.trim())).length;
    } else {
      themWords += n;
    }
  }

  let recentUs = 0;
  let recentTotal = 0;
  for (let i = lines.length - 1; i >= 0 && recentTotal < RECENT_WINDOW_WORDS; i--) {
    const n = wordCount(lines[i].text);
    recentTotal += n;
    if (lines[i].speaker === "us") recentUs += n;
  }

  const total = usWords + themWords;
  return {
    usShare: total ? usWords / total : 0,
    total,
    questions,
    openQuestions,
    dominating: recentTotal >= MIN_WORDS_FOR_NUDGE && recentUs / recentTotal >= DOMINATING_SHARE,
  };
}
