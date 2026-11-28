/**
 * lib/agents/intelAgent.ts
 *
 * The deep read: one Sonnet pass over the whole transcript so far, connected to the prep
 * brief, research, uploaded documents and earlier meetings with the same counterparty.
 * Runs every few minutes during a meeting (the live coach handles second-by-second tips)
 * and once more after it ends. Evidence quotes are checked against the source text, and a
 * "fact" none of whose quotes can be found is shown as an inference.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { SMART_MODEL, generateJson } from "@/lib/llm";
import { FINAL_TASK, INTEL_SYSTEM_PROMPT, LIVE_TASK } from "@/lib/prompts/intel";
import { fenceUntrusted } from "@/lib/prompts/untrusted";
import { formatDealForRecap } from "@/lib/recap/dealSummary";
import { EvidenceChecker } from "@/lib/intel/evidence";
import type { IntelContext } from "@/lib/intel/context";
import type { DealOutcome } from "@/types/agents";
import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";
import type { StrategyBrief } from "@/types/strategy";
import {
  EVIDENCE_SOURCES,
  INTEL_BASES,
  INTEL_CATEGORIES,
  INTEL_IMPACTS,
  type IntelBasis,
  type IntelEvidence,
  type IntelImpact,
  type IntelInsight,
  type IntelReport,
} from "@/types/intel";

const str = (description: string) => ({ type: "string", description });

const INTEL_SCHEMA = {
  type: "object",
  properties: {
    headline: str("The single most important thing for us right now, in one sentence."),
    situation: str("Two or three sentences: where the negotiation stands and how it has moved."),
    insights: {
      type: "array",
      description: "Ranked most influential first.",
      items: {
        type: "object",
        properties: {
          category: { type: "string", enum: [...INTEL_CATEGORIES] },
          title: str("Five to ten words."),
          insight: str("The insight and why it matters."),
          basis: { type: "string", enum: [...INTEL_BASES] },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          impact: { type: "string", enum: [...INTEL_IMPACTS], description: "How much it could change the outcome." },
          evidence: {
            type: "array",
            items: {
              type: "object",
              properties: {
                source: { type: "string", enum: [...EVIDENCE_SOURCES] },
                quote: str("Exact words from that source."),
                ref: str("Who said it, which document, or which earlier meeting (date)."),
              },
              required: ["source", "quote", "ref"],
              additionalProperties: false,
            },
          },
          action: str("What we should do or say about it."),
          status: { type: "string", enum: ["new", "updated", "unchanged"] },
        },
        required: ["category", "title", "insight", "basis", "confidence", "impact", "evidence", "action", "status"],
        additionalProperties: false,
      },
    },
    interests: {
      type: "array",
      description: "Interests, priorities, constraints, concerns, expectations and commitments of the people involved, ours and theirs.",
      items: {
        type: "object",
        properties: {
          who: str("A person or side named in the sources."),
          kind: { type: "string", enum: ["priority", "constraint", "concern", "expectation", "commitment"] },
          interest: { type: "string" },
          stated: { type: "boolean", description: "True if said out loud, false if read between the lines." },
          evidence: str("A short quote or the reasoning behind it."),
        },
        required: ["who", "kind", "interest", "stated", "evidence"],
        additionalProperties: false,
      },
    },
    positionShifts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          term: { type: "string" },
          who: { type: "string" },
          from: { type: "string" },
          to: { type: "string" },
          quote: str("Exact words that show the new position."),
        },
        required: ["term", "who", "from", "to", "quote"],
        additionalProperties: false,
      },
    },
    assumptionsToChallenge: {
      type: "array",
      description: "Assumptions in our brief or approach that the evidence questions.",
      items: {
        type: "object",
        properties: { assumption: { type: "string" }, challenge: { type: "string" } },
        required: ["assumption", "challenge"],
        additionalProperties: false,
      },
    },
    questionsToAsk: {
      type: "array",
      description: "Questions that would test an inference or fill a gap.",
      items: {
        type: "object",
        properties: { question: str("Word for word, ready to ask."), why: { type: "string" } },
        required: ["question", "why"],
        additionalProperties: false,
      },
    },
    retracted: {
      type: "array",
      items: {
        type: "object",
        properties: { title: { type: "string" }, why: { type: "string" } },
        required: ["title", "why"],
        additionalProperties: false,
      },
    },
    evidenceGaps: { type: "array", items: { type: "string" } },
  },
  required: ["headline", "situation", "insights", "interests", "positionShifts", "assumptionsToChallenge", "questionsToAsk", "retracted", "evidenceGaps"],
  additionalProperties: false,
};

/** Past this the start of the transcript is cut (it reached the earlier reads already). */
const MAX_PROMPT_TRANSCRIPT_CHARS = 400_000;
const LIMITS = { live: { insights: 8, maxTokens: 8000 }, final: { insights: 12, maxTokens: 16000 } } as const;

export interface IntelInput {
  mode: "live" | "final";
  meetingId: string;
  transcript: string;
  setup: Partial<MeetingSetup>;
  strategy?: Partial<StrategyBrief> | null;
  research?: Partial<ResearchSummary> | null;
  deal?: DealOutcome;
  context: IntelContext;
  /** The last deep read of this meeting, to build on. */
  previous?: IntelReport | null;
  now?: Date;
}

export function countWords(text: string): number {
  const words = text.trim().match(/\S+/g);
  return words ? words.length : 0;
}

function trimTranscript(transcript: string): string {
  if (transcript.length <= MAX_PROMPT_TRANSCRIPT_CHARS) return transcript;
  const cut = transcript.slice(-MAX_PROMPT_TRANSCRIPT_CHARS);
  return `[The first part of this long meeting is left out here.]\n${cut.slice(cut.indexOf("\n") + 1)}`;
}

function researchText(research: IntelInput["research"]): string {
  const findings = Array.isArray(research?.findings) ? research!.findings!.slice(0, 30) : [];
  const gaps = Array.isArray(research?.gaps) ? research!.gaps!.slice(0, 10) : [];
  if (findings.length === 0 && gaps.length === 0) return "";
  return [
    ...findings.map((f, i) => `[F${i + 1}] (${f.confidence}) ${f.claim}`),
    ...(gaps.length ? [`Research could not find: ${gaps.join("; ")}`] : []),
  ].join("\n");
}

function historyText(context: IntelContext): string {
  const h = context.history;
  if (!h) return "No earlier meetings with this counterparty are on record.";
  const meetings = h.meetings.slice(0, 5).map((m) =>
    [
      `- ${m.date.slice(0, 10)} "${m.meetingTopic}" with ${m.counterpartyContact || "?"}${m.counterpartyRole ? ` (${m.counterpartyRole})` : ""}`,
      `  goal achieved: ${m.achievedGoal || "?"}; outcome: ${m.finalOutcome || "?"}`,
      m.lessonsLearned ? `  our lesson: ${m.lessonsLearned}` : "",
      m.predictedPosition ? `  we had predicted their position as: ${m.predictedPosition}` : "",
      m.whatToImprove ? `  what we said to improve: ${m.whatToImprove}` : "",
    ].filter(Boolean).join("\n")
  );
  const promises = (label: string, items: typeof h.openFromThem) =>
    items.length ? `${label}:\n${items.slice(0, 10).map((f) => `- ${f.task}${f.dueDate ? ` (due ${f.dueDate})` : ""}`).join("\n")}` : "";
  return [
    `Earlier meetings with ${h.company}, newest first:`,
    ...meetings,
    `Their track record: delivered ${h.theirTrackRecord.delivered} of ${h.theirTrackRecord.total} earlier promises.`,
    promises("Still open from them", h.openFromThem),
    promises("Still open from us", h.openFromUs),
    h.contacts.length ? `People met before: ${h.contacts.join(", ")}` : "",
  ].filter(Boolean).join("\n");
}

function pastIntelText(context: IntelContext): string {
  if (context.pastIntel.length === 0) return "";
  return context.pastIntel
    .map((p) =>
      [
        `Deep read of the ${p.date.slice(0, 10)} meeting: ${p.headline}`,
        ...p.insights.map((i) => `- (${i.basis}) ${i.title}: ${i.insight}`),
        ...(p.openQuestions.length ? [`Questions we meant to test: ${p.openQuestions.join(" | ")}`] : []),
      ].join("\n")
    )
    .join("\n\n");
}

/** Context that stays the same for the whole meeting, so it can be cached between reads. */
export function buildIntelSystem(input: IntelInput): Anthropic.TextBlockParam[] {
  const { setup, strategy, research, context } = input;
  const hasStrategy = strategy && Object.keys(strategy).length > 0;
  const research_ = researchText(research);
  const pastIntel = pastIntelText(context);
  const contextText = [
    `=== MEETING SETUP (our side wrote this) ===\n${JSON.stringify(setup, null, 2)}`,
    `=== OUR PREP BRIEF (source "brief") ===\n${hasStrategy ? JSON.stringify(strategy, null, 2) : "No brief was prepared."}`,
    `=== RESEARCH FINDINGS (source "research") ===\n${research_ ? fenceUntrusted(research_, { id: "research" }) : "None."}`,
    `=== COUNTERPARTY MEMORY (source "past_meeting") ===\n${historyText(context)}`,
    pastIntel ? `=== EARLIER DEEP READS (source "past_meeting"; our own earlier analysis, not facts) ===\n${pastIntel}` : "",
  ].filter(Boolean).join("\n\n");
  return [
    { type: "text", text: INTEL_SYSTEM_PROMPT },
    { type: "text", text: contextText, cache_control: { type: "ephemeral" } },
  ];
}

function previousText(previous: IntelReport | null | undefined): string {
  if (!previous) return "";
  return [
    `Headline then: ${previous.headline}`,
    ...previous.insights.map((i) => `- [${i.category}, ${i.basis}] ${i.title}: ${i.insight}`),
  ].join("\n");
}

export function buildIntelPrompt(input: IntelInput): string {
  const { context, deal, previous, mode } = input;
  const docs = context.documents.length
    ? context.documents.map((d) => fenceUntrusted(d.text, { source: "document", filename: d.filename })).join("\n")
    : "None found.";
  const excerpts = context.pastExcerpts.length
    ? context.pastExcerpts.map((e) => fenceUntrusted(e.text, { source: "past_meeting", date: e.date.slice(0, 10) })).join("\n")
    : "None found.";
  const notes = context.notes.length ? `\nNOT AVAILABLE FOR THIS READ: ${context.notes.join(" ")}\n` : "";
  const prev = previousText(previous);
  return `UPLOADED DOCUMENTS, most relevant passages (source "document"):
${docs}

EARLIER MEETINGS WITH THIS COUNTERPARTY, most relevant transcript passages (source "past_meeting"):
${excerpts}
${notes}${formatDealForRecap(deal)}
${prev ? `PREVIOUS DEEP READ OF THIS MEETING:\n${prev}\n` : ""}
TRANSCRIPT OF THIS MEETING SO FAR (source "transcript"; "Me" is us, "Counterparty" is them):
${fenceUntrusted(trimTranscript(input.transcript), { source: "transcript" })}

${mode === "live" ? LIVE_TASK : FINAL_TASK}`;
}

interface RawEvidence { source: string; quote: string; ref: string }
interface RawInsight {
  category: string; title: string; insight: string; basis: string; confidence: string;
  impact: string; evidence: RawEvidence[]; action: string; status: string;
}
interface RawReport {
  headline: string; situation: string; insights: RawInsight[];
  interests: IntelReport["interests"]; positionShifts: Omit<IntelReport["positionShifts"][number], "verified">[];
  assumptionsToChallenge: IntelReport["assumptionsToChallenge"]; questionsToAsk: IntelReport["questionsToAsk"];
  retracted: IntelReport["retracted"]; evidenceGaps: string[];
}

const asArray = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const asStr = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T =>
  options.includes(v as T) ? (v as T) : fallback;
const IMPACT_RANK: Record<IntelImpact, number> = { critical: 0, high: 1, medium: 2, low: 3 };

/**
 * Turns Claude's answer into a report the UI can trust the shape of: checks every quote
 * against its source, demotes unsupported facts, ranks by impact and caps the counts.
 */
export function normalizeIntel(raw: Partial<RawReport>, input: IntelInput, checker: EvidenceChecker): IntelReport {
  const now = input.now ?? new Date();
  const insights: IntelInsight[] = asArray<RawInsight>(raw.insights)
    .map((r, index) => {
      const evidence: IntelEvidence[] = asArray<RawEvidence>(r?.evidence)
        .map((e) => {
          const source = oneOf(e?.source, EVIDENCE_SOURCES, "transcript");
          const quote = asStr(e?.quote);
          return { source, quote, ref: asStr(e?.ref), verified: checker.check(source, quote) };
        })
        .filter((e) => e.quote);
      let basis: IntelBasis = oneOf(r?.basis, INTEL_BASES, "inference");
      const downgraded = basis === "fact" && !evidence.some((e) => e.verified);
      if (downgraded) basis = "inference";
      return {
        id: `${now.getTime().toString(36)}-${index}`,
        category: oneOf(r?.category, INTEL_CATEGORIES, "overlooked_detail"),
        title: asStr(r?.title),
        insight: asStr(r?.insight),
        basis,
        confidence: oneOf(r?.confidence, ["high", "medium", "low"] as const, "low"),
        impact: oneOf(r?.impact, INTEL_IMPACTS, "medium"),
        evidence,
        action: asStr(r?.action),
        status: oneOf(r?.status, ["new", "updated", "unchanged"] as const, "new"),
        ...(downgraded ? { downgraded: true } : {}),
      };
    })
    .filter((i) => i.title || i.insight)
    // Stable: Claude's own order breaks ties within an impact level.
    .map((insight, order) => ({ insight, order }))
    .sort((a, b) => IMPACT_RANK[a.insight.impact] - IMPACT_RANK[b.insight.impact] || a.order - b.order)
    .map(({ insight }) => insight)
    .slice(0, LIMITS[input.mode].insights);

  const pairs = <K extends string>(v: unknown, keys: readonly K[], max: number) =>
    asArray<Record<K, unknown>>(v)
      .map((item) => Object.fromEntries(keys.map((k) => [k, asStr(item?.[k])])) as Record<K, string>)
      .filter((item) => keys.every((k) => item[k]))
      .slice(0, max);

  return {
    mode: input.mode,
    generatedAt: now.toISOString(),
    wordsAnalyzed: countWords(input.transcript),
    headline: asStr(raw.headline),
    situation: asStr(raw.situation),
    insights,
    interests: asArray<IntelReport["interests"][number]>(raw.interests)
      .filter((i) => asStr(i?.who) && asStr(i?.interest))
      .map((i) => ({
        who: asStr(i.who),
        kind: oneOf(i.kind, ["priority", "constraint", "concern", "expectation", "commitment"] as const, "priority"),
        interest: asStr(i.interest),
        stated: i.stated === true,
        evidence: asStr(i.evidence),
      }))
      .slice(0, 16),
    positionShifts: pairs(raw.positionShifts, ["term", "who", "from", "to", "quote"] as const, 12).map((s) => ({
      ...s,
      verified: checker.check("transcript", s.quote),
    })),
    assumptionsToChallenge: pairs(raw.assumptionsToChallenge, ["assumption", "challenge"] as const, 6),
    questionsToAsk: pairs(raw.questionsToAsk, ["question", "why"] as const, 6),
    retracted: pairs(raw.retracted, ["title", "why"] as const, 8),
    evidenceGaps: asArray<unknown>(raw.evidenceGaps).map(asStr).filter(Boolean).slice(0, 8),
    sourcesUsed: {
      pastMeetings: input.context.history?.meetings.length ?? 0,
      documents: input.context.documents.length,
      hadBrief: Boolean(input.strategy && Object.keys(input.strategy).length > 0),
      notes: input.context.notes,
    },
  };
}

/** The text of each source the quotes may come from, for checking them. */
export function evidenceSources(input: IntelInput, system: Anthropic.TextBlockParam[]): Record<string, string> {
  const { context } = input;
  const pastText = [
    system[1]?.text ?? "",
    ...context.pastExcerpts.map((e) => e.text),
  ].join("\n");
  return {
    transcript: input.transcript,
    past_meeting: pastText,
    brief: `${JSON.stringify(input.strategy ?? {})}\n${JSON.stringify(input.setup ?? {})}`,
    research: researchText(input.research),
    document: context.documents.map((d) => d.text).join("\n"),
  };
}

export class IntelAgent {
  async run(input: IntelInput): Promise<IntelReport> {
    const system = buildIntelSystem(input);
    const raw = await generateJson<Partial<RawReport>>({
      label: input.mode === "live" ? "IntelAgent (live)" : "IntelAgent (final)",
      model: SMART_MODEL,
      effort: input.mode === "live" ? "medium" : "high",
      maxTokens: LIMITS[input.mode].maxTokens,
      system,
      prompt: buildIntelPrompt(input),
      schema: INTEL_SCHEMA,
    });
    return normalizeIntel(raw ?? {}, input, new EvidenceChecker(evidenceSources(input, system)));
  }
}
