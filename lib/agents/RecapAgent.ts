import { SMART_MODEL, generateJson } from "@/lib/llm";
import { MeetingRecapSchema, SKILL_VERDICTS, type CoachingDimension, type CoachingScore, type MeetingRecap, type SkillReviewItem } from "@/types/recap";
import { DEBRIEF_PLAYBOOK, TECHNIQUE_IDS, isTechniqueId } from "@/lib/prompts/playbook";
import { computeTalkStats, type SpokenLine } from "@/lib/agents/talkStats";
import type { MeetingSetup } from "@/types/meeting";
import type { StrategyBrief } from "@/types/strategy";
import type { Commitment } from "@/types/commitment";
import type { DealOutcome } from "@/types/agents";
import { formatDealForRecap } from "@/lib/recap/dealSummary";

const COMMITMENT_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string" },
    speaker: { type: "string", enum: ["us", "them"] },
    text: { type: "string" },
    timestamp: { type: "string" },
    confirmed: { type: "boolean" }
  },
  required: ["id", "speaker", "text", "timestamp", "confirmed"],
  additionalProperties: false
};

const RECAP_SCHEMA = {
  type: "object",
  properties: {
    outcome: { type: "string" },
    commitmentsUs: { type: "array", items: COMMITMENT_SCHEMA },
    commitmentsThem: { type: "array", items: COMMITMENT_SCHEMA },
    actionItems: {
      type: "array",
      items: {
        type: "object",
        properties: {
          task: { type: "string" },
          owner: { type: "string" },
          side: { type: "string", enum: ["us", "them"], description: "us if our side owes this, them if the other side does." },
          deadline: { type: "string" },
          dueDate: { type: "string", description: "The deadline as YYYY-MM-DD, worked out from the meeting date. Empty string if there is no clear date." }
        },
        required: ["task", "owner", "side", "dueDate"],
        additionalProperties: false
      }
    },
    keyMoments: { type: "array", items: { type: "string" } },
    whatWorked: { type: "string" },
    whatToImprove: { type: "string" },
    nextSteps: { type: "array", items: { type: "string" } },
    followUpEmail: { type: "string" },
    coaching: {
      type: "array",
      description: "One entry per dimension, each scored 1 (poor) to 5 (excellent).",
      items: {
        type: "object",
        properties: {
          dimension: { type: "string", enum: ["plan", "listening", "anchoring", "trading", "walkAway"] },
          score: { type: "integer", description: "1 to 5" },
          evidence: { type: "string", description: "One sentence citing what was actually said." }
        },
        required: ["dimension", "score", "evidence"],
        additionalProperties: false
      }
    },
    skillReview: {
      type: "array",
      description: "3-6 playbook skills our side used well, missed or misused, most instructive first.",
      items: {
        type: "object",
        properties: {
          technique: { type: "string", enum: [...TECHNIQUE_IDS] },
          verdict: { type: "string", enum: [...SKILL_VERDICTS] },
          moment: { type: "string", description: "What happened, quoting the transcript." },
          betterLine: { type: "string", description: "The exact words to use next time in a similar moment (or to keep using, if used well)." }
        },
        required: ["technique", "verdict", "moment", "betterLine"],
        additionalProperties: false
      }
    }
  },
  required: ["outcome", "commitmentsUs", "commitmentsThem", "actionItems", "keyMoments", "whatWorked", "whatToImprove", "nextSteps", "followUpEmail", "coaching", "skillReview"],
  additionalProperties: false
};

const SYSTEM_PROMPT = `You are an expert at extracting structured intelligence from negotiation transcripts. Be precise and specific — only reference things actually said. Compare the actual outcome against the original strategy brief to assess what worked and what didn't.

whatWorked and whatToImprove must explicitly reference the ORIGINAL strategy ("the brief recommended holding firm on X, and that approach worked because..."). This comparison against the pre-meeting plan is what makes the recap genuinely useful rather than a generic summary.

coaching scores our side's negotiating, each dimension 1-5 with one sentence of evidence from the transcript:
- plan: did we follow the brief's recommended strategy and use our leverage points?
- listening: did we ask good questions and let them talk? (Measured talk share and question counts are given.)
- anchoring: did we put the first, ambitious number on the key terms, or let them anchor?
- trading: did every concession we made get something back?
- walkAway: did we hold our walk-away point? Score 5 if it was never tested.
Be honest; a 3 is an ordinary performance.

skillReview picks the 3-6 most instructive moments for our side's negotiating skill, judged with the playbook below: a move we used well ("used_well"), a moment that called for a move we didn't make ("missed"), or a move that went wrong ("backfired"). Each names the playbook technique, quotes the moment, and gives the exact better line. When the brief had a plan (accusation audit, trades, packages, objection responses), check whether we used it. whatToImprove and nextSteps should draw on the same skills.

When a final deal sheet and concession log are given (tracked live during the meeting), treat them as the record of where each term ended: outcome must state the final position on each key term and which are agreed versus still open, and the trading score must reflect the logged concessions, especially ones we gave with nothing in return. Check them against the transcript and trust the transcript where they disagree.

When people on their side are listed, outcome must say where each of them stands, and the follow-up email and next steps must be aimed at the decision maker and answer any open objection from a blocker. Use only the people listed; do not invent roles.

Field guidance: outcome is a one-paragraph summary of where the deal stands; keyMoments has 3-7 pivotal moments; nextSteps has 1-8 strategic recommendations; actionItems has at most 20 concrete tasks with owners; followUpEmail is a complete, ready-to-send plain-text email.

${DEBRIEF_PLAYBOOK}`;

export class RecapAgent {
  async run(
    setup: MeetingSetup,
    fullTranscript: string,
    strategy: StrategyBrief,
    commitments: Commitment[],
    meetingDate: string = new Date().toISOString().slice(0, 10),
    deal?: DealOutcome
  ): Promise<MeetingRecap> {
    const talk = computeTalkStats(parseTranscriptLines(fullTranscript));
    // The whole transcript goes in: Claude's context window holds even long meetings.
    const userPrompt = `
ORIGINAL STRATEGY BRIEF:
${JSON.stringify(strategy, null, 2)}

PRE-MEETING SETUP:
${JSON.stringify(setup, null, 2)}

EXTRACTED COMMITMENTS:
${JSON.stringify(commitments || [], null, 2)}

MEETING DATE: ${meetingDate}
${formatDealForRecap(deal)}
MEASURED FROM THE TRANSCRIPT:
- Our share of talking: ${Math.round(talk.usShare * 100)}%
- Questions we asked: ${talk.questions} (${talk.openQuestions} open)

FULL TRANSCRIPT:
${fullTranscript}

Please generate the structured recap now.
`;

    const raw = await generateJson<MeetingRecap & { coaching?: RawCoaching[] }>({
      label: "RecapAgent",
      model: SMART_MODEL,
      effort: "medium",
      system: SYSTEM_PROMPT,
      prompt: userPrompt,
      schema: RECAP_SCHEMA,
    });

    const { coaching, ...rest } = raw;
    const recap = normalizeRecap(rest);
    recap.coachingScore = buildCoachingScore(coaching ?? [], talk);

    const validated = MeetingRecapSchema.safeParse(recap);
    if (!validated.success) {
      // Shape is guaranteed by normalizeRecap; this only means a field is thinner than we'd like.
      console.warn('[RecapAgent] Recap did not meet quality checks, returning it anyway:', validated.error);
    }
    return recap;
  }
}

interface RawCoaching {
  dimension: CoachingDimension;
  score: number;
  evidence: string;
}

const DIMENSIONS: CoachingDimension[] = ["plan", "listening", "anchoring", "trading", "walkAway"];

/** "Me: ..." / "Counterparty: ..." lines, as the live page writes the transcript. */
export function parseTranscriptLines(transcript: string): SpokenLine[] {
  return transcript
    .split("\n")
    .map((line) => {
      // "Counterparty (Priya, CFO): ..." when the user named the speaker.
      const m = line.match(/^\s*(Me|Counterparty)(?:\s*\((?:[^()]|\([^()]*\))*\))?\s*:\s*(.*)$/i);
      if (!m || !m[2].trim()) return null;
      return { speaker: m[1].toLowerCase() === "me" ? "us" : "them", text: m[2].trim() } as SpokenLine;
    })
    .filter((l): l is SpokenLine => l !== null);
}

/** One score per dimension, clamped to 1-5, in a fixed order; overall is their average out of 100. */
export function buildCoachingScore(
  coaching: RawCoaching[],
  talk: { usShare: number; questions: number; openQuestions: number }
): CoachingScore | undefined {
  const dimensions = DIMENSIONS.flatMap((dimension) => {
    const entry = coaching.find((c) => c?.dimension === dimension);
    if (!entry || !Number.isFinite(entry.score)) return [];
    return [{ dimension, score: Math.min(5, Math.max(1, Math.round(entry.score))), evidence: String(entry.evidence ?? "").trim() }];
  });
  if (dimensions.length === 0) return undefined;
  const avg = dimensions.reduce((sum, d) => sum + d.score, 0) / dimensions.length;
  return {
    overall: Math.round((avg / 5) * 100),
    dimensions,
    talk: { usShare: talk.usShare, questions: talk.questions, openQuestions: talk.openQuestions },
  };
}

const asArray = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
const asString = (value: unknown): string => (typeof value === "string" ? value : "");

/** Guarantees every field the recap page reads exists with the right type, so it can't crash on a thin reply. */
export function normalizeRecap(raw: Partial<MeetingRecap>): MeetingRecap {
  return {
    outcome: asString(raw.outcome),
    commitmentsUs: asArray(raw.commitmentsUs),
    commitmentsThem: asArray(raw.commitmentsThem),
    actionItems: asArray<MeetingRecap["actionItems"][number]>(raw.actionItems).map((a) => {
      const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(asString(a.dueDate)) ? a.dueDate : undefined;
      const side = a.side === "us" || a.side === "them" ? a.side : undefined;
      return { task: asString(a.task), owner: asString(a.owner), ...(side ? { side } : {}), ...(a.deadline ? { deadline: a.deadline } : {}), ...(dueDate ? { dueDate } : {}) };
    }),
    keyMoments: asArray<string>(raw.keyMoments),
    whatWorked: asString(raw.whatWorked),
    whatToImprove: asString(raw.whatToImprove),
    nextSteps: asArray<string>(raw.nextSteps),
    followUpEmail: asString(raw.followUpEmail),
    ...(raw.skillReview !== undefined ? { skillReview: normalizeSkillReview(raw.skillReview) } : {}),
  };
}

/** Keeps well-formed skill review entries with a known technique and verdict, at most 6. */
export function normalizeSkillReview(raw: unknown): SkillReviewItem[] {
  return asArray<Record<string, unknown>>(raw)
    .filter((x) => x && typeof x === "object")
    .map((x) => ({
      technique: x.technique,
      verdict: x.verdict,
      moment: asString(x.moment).trim(),
      betterLine: asString(x.betterLine).trim(),
    }))
    .filter((x): x is SkillReviewItem =>
      isTechniqueId(x.technique) && (SKILL_VERDICTS as readonly unknown[]).includes(x.verdict) && x.moment.length > 0)
    .slice(0, 6);
}
