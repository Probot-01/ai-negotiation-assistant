"use client";

import React from "react";
import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";
import type { StrategyBrief } from "@/types/strategy";
import { findingLabel, parseCitations, stripCitations } from "@/lib/research/citations";

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Renders brief text with [F2]-style markers turned into links to the finding's sources. */
export function CitedText({ text, research }: { text: string; research: ResearchSummary | null }) {
  const findings = research?.findings ?? [];
  const sourcesById = new Map((research?.sources ?? []).map((s) => [s.id, s]));
  const segments = parseCitations(text, findings.length);

  return (
    <>
      {segments.map((seg, i) => {
        if (seg.type === "text") return <React.Fragment key={i}>{seg.text}</React.Fragment>;
        return (
          <sup key={i} className="ml-0.5 whitespace-nowrap">
            {seg.findingIndexes.map((fi) => {
              const finding = findings[fi];
              const source = sourcesById.get(finding.supportingSourceIds[0]);
              const label = findingLabel(fi);
              const title = `${finding.claim}${source ? `\nSource: ${source.title} (${hostname(source.url)})` : ""}`;
              return source ? (
                <a
                  key={fi}
                  href={source.url}
                  target="_blank"
                  rel="noreferrer"
                  title={title}
                  className="mx-0.5 text-[10px] font-mono text-indigo-400 hover:text-indigo-300 underline decoration-dotted"
                >
                  {label}
                </a>
              ) : (
                <span key={fi} title={title} className="mx-0.5 text-[10px] font-mono text-neutral-500">{label}</span>
              );
            })}
          </sup>
        );
      })}
    </>
  );
}

/** One-screen summary for a glance before (or during) the meeting. */
export function CheatSheet({ setup, strategy }: { setup: MeetingSetup; strategy: StrategyBrief }) {
  const leverage = strategy.ourLeveragePoints.slice(0, 3).map(stripCitations);
  const questions = strategy.suggestedQuestions.filter((q) => q && q.trim().length > 3).slice(0, 3).map(stripCitations);
  const topFlag = strategy.redFlags[0] ? stripCitations(strategy.redFlags[0]) : null;

  return (
    <section aria-label="Cheat sheet" className="mb-6 rounded-lg border border-indigo-900/60 bg-indigo-950/20 p-4 text-sm">
      <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-300 mb-3">Cheat sheet</h3>
      <dl className="space-y-3">
        <div>
          <dt className="text-[11px] uppercase text-neutral-500">Goal</dt>
          <dd className="text-white">{setup.userGoal}</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase text-amber-500">Walk away if</dt>
          <dd className="text-amber-100">{setup.walkAwayCondition}</dd>
        </div>
        {leverage.length > 0 && (
          <div>
            <dt className="text-[11px] uppercase text-neutral-500">Top leverage</dt>
            <dd>
              <ol className="list-decimal list-inside space-y-1 text-neutral-200">
                {leverage.map((l, i) => <li key={i}>{l}</li>)}
              </ol>
            </dd>
          </div>
        )}
        {questions.length > 0 && (
          <div>
            <dt className="text-[11px] uppercase text-neutral-500">Ask</dt>
            <dd>
              <ol className="list-decimal list-inside space-y-1 text-neutral-200">
                {questions.map((q, i) => <li key={i}>{q}</li>)}
              </ol>
            </dd>
          </div>
        )}
        {topFlag && (
          <div>
            <dt className="text-[11px] uppercase text-rose-400">Watch for</dt>
            <dd className="text-rose-100">{topFlag}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

/** The research findings the brief cites, each linked to its sources, plus what research missed. */
export function KeyFindings({ research }: { research: ResearchSummary }) {
  const sourcesById = new Map(research.sources.map((s) => [s.id, s]));
  const confidenceClass: Record<string, string> = {
    high: "text-emerald-400",
    medium: "text-amber-400",
    low: "text-neutral-500",
  };

  return (
    <div className="space-y-3">
      {(research.findings ?? []).length === 0 && <p className="text-neutral-500">No findings were extracted from the research.</p>}
      <ol className="space-y-2">
        {(research.findings ?? []).map((f, i) => (
          <li key={i} className="flex gap-2">
            <span className="font-mono text-xs text-indigo-400 pt-0.5">{findingLabel(i)}</span>
            <div>
              <span>{f.claim}</span>{" "}
              <span className={`text-[10px] uppercase ${confidenceClass[f.confidence] ?? ""}`}>{f.confidence}</span>
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs">
                {f.supportingSourceIds.map((id) => {
                  const src = sourcesById.get(id);
                  return src ? (
                    <a key={id} href={src.url} target="_blank" rel="noreferrer" className="text-neutral-500 hover:text-indigo-300 underline decoration-dotted">
                      {hostname(src.url)}{src.publishedDate ? ` · ${src.publishedDate.slice(0, 10)}` : ""}
                    </a>
                  ) : null;
                })}
              </div>
            </div>
          </li>
        ))}
      </ol>
      {(research.gaps ?? []).length > 0 && (
        <div className="pt-2 border-t border-neutral-800">
          <h4 className="text-xs font-bold uppercase text-neutral-500 mb-1">Not covered by research (probe these in the meeting)</h4>
          <ul className="list-disc list-inside text-neutral-400 space-y-0.5">
            {(research.gaps ?? []).map((g, i) => <li key={i}>{g}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
