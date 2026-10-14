import { SMART_MODEL, generateJson } from "@/lib/llm";
import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";
import type { ExtractedEntity } from "@/types/entity";
import { StrategyBriefSchema, type StrategyBrief } from "@/types/strategy";
import { STRATEGY_SYSTEM_PROMPT, STRATEGY_USER_PROMPT } from "@/lib/prompts/strategyAgent";
import { fenceUntrusted } from "@/lib/prompts/untrusted";
import { findingLabel, sourceLabel } from "@/lib/research/citations";

const STRATEGY_SCHEMA = {
  type: "object",
  properties: {
    situationAnalysis: { type: "string" },
    theirLikelyPosition: { type: "string" },
    theirConstraints: { type: "array", items: { type: "string" } },
    ourLeveragePoints: { type: "array", items: { type: "string" } },
    recommendedStrategy: { type: "string" },
    suggestedQuestions: {
      type: "array",
      items: { type: "string" },
      description: "Exactly 5 open-ended questions ordered by importance",
    },
    redFlags: { type: "array", items: { type: "string" } },
    batnaReminder: { type: "string" }
  },
  required: [
    "situationAnalysis", "theirLikelyPosition", "theirConstraints",
    "ourLeveragePoints", "recommendedStrategy", "suggestedQuestions",
    "redFlags", "batnaReminder"
  ],
  additionalProperties: false
};

/**
 * Research as the model sees it: findings labelled F1.. (what the brief cites),
 * each fenced because it was distilled from web pages. If extraction produced
 * no findings, the raw sources are shown instead so the brief still has material.
 */
export function formatResearchForPrompt(research: ResearchSummary): string {
  const titles = new Map(research.sources.map((s) => [s.id, s.publishedDate ? `${s.title} (${s.publishedDate.slice(0, 10)})` : s.title]));
  const parts: string[] = [];

  if (research.findings.length > 0) {
    parts.push("FINDINGS (cite these as [F1], [F2], ...):");
    research.findings.forEach((f, i) => {
      parts.push(fenceUntrusted(f.claim, {
        id: findingLabel(i),
        confidence: f.confidence,
        sources: f.supportingSourceIds.map((id) => titles.get(id)).filter(Boolean).join("; "),
      }));
    });
  } else if (research.sources.length > 0) {
    parts.push("No findings were extracted, so there is nothing to cite. Raw sources for context:");
    research.sources.forEach((s, i) => {
      parts.push(fenceUntrusted(s.snippet, { id: sourceLabel(i), title: s.title, published: s.publishedDate }));
    });
  } else {
    parts.push("No web research is available for this meeting. Base the brief on the meeting setup and say clearly where research would have helped.");
  }

  if (research.gaps.length > 0) {
    parts.push(`\nNOT COVERED BY RESEARCH: ${research.gaps.join("; ")}`);
  }
  return parts.join("\n\n");
}

/** Material from the user's own uploaded documents, retrieved for this meeting. */
export interface DocumentContext {
  excerpts: { text: string; sourceId: string; filename?: string }[];
  entities: ExtractedEntity[];
}

/** Caps so uploaded documents can't crowd the research out of the prompt. */
export const MAX_DOC_EXCERPTS = 8;
const MAX_EXCERPT_CHARS = 2_000;
const MAX_DOC_CHARS = 12_000;
const MAX_ENTITIES = 25;
const MAX_ENTITY_CHARS = 4_000;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function describeEntity(e: ExtractedEntity): string {
  const attrs = Object.entries(e.attributes ?? {})
    .filter(([, v]) => v !== null && v !== "")
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");
  const claims = (e.relatedClaims ?? []).slice(0, 3).join(" | ");
  return clip(`- ${e.name} (${e.type})${attrs ? ` — ${attrs}` : ""}${claims ? `. Claims: ${claims}` : ""}`, 400);
}

/**
 * The user's uploaded documents as the model sees them: excerpts labelled D1..
 * and the entities extracted from them, all fenced because the files' contents
 * were not written by us (a contract or email thread can contain anything).
 */
export function formatDocumentsForPrompt(docs: DocumentContext | null | undefined): string {
  if (!docs || (docs.excerpts.length === 0 && docs.entities.length === 0)) {
    return "The user did not upload any documents for this meeting (or none matched the goal and topic).";
  }
  const parts: string[] = [];

  let used = 0;
  const excerpts = docs.excerpts.slice(0, MAX_DOC_EXCERPTS);
  if (excerpts.length > 0) parts.push("EXCERPTS FROM THE USER'S DOCUMENTS (most relevant first):");
  excerpts.forEach((ex, i) => {
    if (used >= MAX_DOC_CHARS) return;
    const text = clip(ex.text.trim(), Math.min(MAX_EXCERPT_CHARS, MAX_DOC_CHARS - used));
    used += text.length;
    parts.push(fenceUntrusted(text, { id: `D${i + 1}`, file: ex.filename }));
  });

  if (docs.entities.length > 0) {
    let entityText = "";
    for (const e of docs.entities.slice(0, MAX_ENTITIES)) {
      const line = describeEntity(e);
      if (entityText.length + line.length > MAX_ENTITY_CHARS) break;
      entityText += `${line}\n`;
    }
    parts.push("PEOPLE, COMPANIES AND FIGURES NAMED IN THOSE DOCUMENTS:");
    parts.push(fenceUntrusted(entityText.trim(), { id: "entities" }));
  }
  return parts.join("\n\n");
}

/** Last-resort cleanup so a brief that still fails validation never shows "undefined". */
export function normaliseBrief(input: Record<string, unknown>): StrategyBrief {
  const text = (v: unknown, fallback: string) => (typeof v === "string" && v.trim() ? v.trim() : fallback);
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim()) : []);
  const missing = "Not generated — try regenerating the brief.";
  const questions = list(input.suggestedQuestions).slice(0, 5);
  return {
    situationAnalysis: text(input.situationAnalysis, missing),
    theirLikelyPosition: text(input.theirLikelyPosition, missing),
    theirConstraints: list(input.theirConstraints).slice(0, 8),
    ourLeveragePoints: list(input.ourLeveragePoints).slice(0, 8),
    recommendedStrategy: text(input.recommendedStrategy, missing),
    suggestedQuestions: [0, 1, 2, 3, 4].map((i) => questions[i] ?? "") as StrategyBrief["suggestedQuestions"],
    redFlags: list(input.redFlags),
    batnaReminder: text(input.batnaReminder, missing),
  };
}

/** Trims harmless overshoot (e.g. 6 questions) so it does not cost a retry. */
function trimOvershoot(input: Record<string, unknown>): Record<string, unknown> {
  const out = { ...input };
  if (Array.isArray(out.suggestedQuestions)) out.suggestedQuestions = out.suggestedQuestions.slice(0, 5);
  if (Array.isArray(out.theirConstraints)) out.theirConstraints = out.theirConstraints.slice(0, 8);
  if (Array.isArray(out.ourLeveragePoints)) out.ourLeveragePoints = out.ourLeveragePoints.slice(0, 8);
  return out;
}

function describeIssues(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return error.issues.map((i) => `- ${i.path.map(String).join(".") || "(root)"}: ${i.message}`).join("\n");
}

export class StrategyAgent {
  async run(setup: MeetingSetup, research: ResearchSummary, documents?: DocumentContext | null): Promise<StrategyBrief> {
    // Function replacers so "$&"-style sequences in user text are inserted literally.
    const userPrompt = STRATEGY_USER_PROMPT
      .replace("{setup}", () => JSON.stringify(setup, null, 2))
      .replace("{research}", () => formatResearchForPrompt(research))
      .replace("{documents}", () => formatDocumentsForPrompt(documents));

    const generate = (prompt: string) =>
      generateJson<Record<string, unknown>>({
        label: "StrategyAgent",
        model: SMART_MODEL,
        effort: "medium",
        system: STRATEGY_SYSTEM_PROMPT,
        prompt,
        schema: STRATEGY_SCHEMA,
      });

    const first = trimOvershoot(await generate(userPrompt));
    const firstCheck = StrategyBriefSchema.safeParse(first);
    if (firstCheck.success) return firstCheck.data as StrategyBrief;

    // One retry with the validation errors fed back.
    console.warn("[StrategyAgent] Brief failed validation, retrying once:", describeIssues(firstCheck.error));
    const second = trimOvershoot(await generate(
      `${userPrompt}\n\nYour previous brief failed these checks. Produce a complete brief that fixes them:\n${describeIssues(firstCheck.error)}`
    ));
    const secondCheck = StrategyBriefSchema.safeParse(second);
    if (secondCheck.success) return secondCheck.data as StrategyBrief;

    console.warn("[StrategyAgent] Brief still failed validation, using it with gaps filled:", describeIssues(secondCheck.error));
    return normaliseBrief(second);
  }
}
