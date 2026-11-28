"use client";

import React, { useState } from "react";
import type { IntelBasis, IntelCategory, IntelImpact, IntelInsight, IntelReport } from "@/types/intel";

const CATEGORY_LABEL: Record<IntelCategory, string> = {
  leverage: "Leverage",
  unstated_interest: "Unstated interest",
  inconsistency: "Inconsistency",
  position_shift: "Position shift",
  opportunity: "Opportunity",
  risk: "Risk",
  decision_dynamics: "Who decides",
  overlooked_detail: "Overlooked detail",
  cross_meeting: "Across meetings",
  assumption_check: "Assumption check",
};

const BASIS_STYLE: Record<IntelBasis, { label: string; className: string; title: string }> = {
  fact: { label: "Fact", className: "bg-emerald-900/50 text-emerald-300", title: "Stated in a source; the quote was found there." },
  inference: { label: "Inference", className: "bg-amber-900/40 text-amber-300", title: "A reasoned reading of the evidence, not something anyone said." },
  speculation: { label: "Speculation", className: "bg-neutral-800 text-neutral-400", title: "A possibility with thin evidence. Test it before relying on it." },
};

const IMPACT_STYLE: Record<IntelImpact, string> = {
  critical: "text-rose-300",
  high: "text-orange-300",
  medium: "text-sky-300",
  low: "text-neutral-500",
};

const SOURCE_LABEL: Record<string, string> = {
  transcript: "This meeting",
  past_meeting: "Earlier meeting",
  brief: "Prep brief",
  research: "Research",
  document: "Document",
};

function InsightCard({ insight }: { insight: IntelInsight }) {
  const [open, setOpen] = useState(false);
  const basis = BASIS_STYLE[insight.basis];
  return (
    <li className="rounded-lg border border-violet-900/40 bg-violet-950/20 p-3" data-testid="intel-insight">
      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
        <span className={IMPACT_STYLE[insight.impact]}>{insight.impact}</span>
        <span className="text-violet-400">{CATEGORY_LABEL[insight.category]}</span>
        <span className={`rounded px-1.5 py-0.5 normal-case tracking-normal ${basis.className}`} title={basis.title}>
          {basis.label}
          {insight.insight && insight.confidence !== "high" ? `, ${insight.confidence} confidence` : ""}
        </span>
        {insight.downgraded && (
          <span className="rounded bg-amber-950/60 px-1.5 py-0.5 normal-case tracking-normal text-amber-400" title="Claude called this a fact, but its quotes weren't found in the sources.">
            quote not found
          </span>
        )}
        {insight.status !== "new" && <span className="normal-case tracking-normal text-neutral-500">{insight.status}</span>}
      </div>
      <p className="mt-1 text-sm font-semibold text-violet-100">{insight.title}</p>
      <p className="mt-0.5 text-sm text-violet-200/80">{insight.insight}</p>
      {insight.action && (
        <p className="mt-1.5 text-sm text-white">
          <span className="text-violet-400" aria-hidden>→ </span>
          {insight.action}
        </p>
      )}
      {insight.evidence.length > 0 && (
        <div className="mt-1.5">
          <button onClick={() => setOpen((o) => !o)} className="text-[11px] text-violet-400 hover:text-violet-200" aria-expanded={open}>
            {open ? "Hide evidence" : `Evidence (${insight.evidence.length})`}
          </button>
          {open && (
            <ul className="mt-1 space-y-1">
              {insight.evidence.map((e, i) => (
                <li key={i} className="text-xs text-neutral-300">
                  <span className="text-neutral-500">{SOURCE_LABEL[e.source] ?? e.source}{e.ref ? `, ${e.ref}` : ""}: </span>
                  <q className="italic">{e.quote}</q>
                  {!e.verified && <span className="ml-1 text-[10px] uppercase text-amber-500" title="These exact words weren't found in that source.">not found</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-4">
      <h4 className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-violet-400/80">{title}</h4>
      {children}
    </section>
  );
}

/**
 * A deep read. `compact` (the live panel) shows the top insights and questions; the full view
 * (the recap) shows everything, including interests, position shifts and what to rethink.
 */
export function IntelReportView({ report, compact = false }: { report: IntelReport; compact?: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const shown = compact && !showAll ? report.insights.slice(0, 3) : report.insights;
  const { sourcesUsed } = report;
  return (
    <div>
      {report.headline && <p className="text-sm font-semibold text-white" data-testid="intel-headline">{report.headline}</p>}
      {!compact && report.situation && <p className="mt-1 text-sm text-neutral-300">{report.situation}</p>}

      {report.insights.length === 0 ? (
        <p className="mt-2 text-sm italic text-neutral-500">Nothing beyond what was said outright yet.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {shown.map((insight) => <InsightCard key={insight.id} insight={insight} />)}
        </ul>
      )}
      {compact && report.insights.length > 3 && (
        <button onClick={() => setShowAll((s) => !s)} className="mt-1.5 text-xs text-violet-400 hover:text-violet-200">
          {showAll ? "Show fewer" : `Show all ${report.insights.length}`}
        </button>
      )}

      {report.questionsToAsk.length > 0 && (
        <Section title="Ask to find out">
          <ul className="space-y-1">
            {(compact ? report.questionsToAsk.slice(0, 2) : report.questionsToAsk).map((q, i) => (
              <li key={i} className="text-sm text-violet-100">
                <span className="text-violet-500" aria-hidden>? </span>“{q.question}”
                {!compact && <span className="block pl-3 text-xs text-neutral-400">{q.why}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {!compact && report.interests.length > 0 && (
        <Section title="Interests, constraints and concerns">
          <ul className="space-y-1">
            {report.interests.map((it, i) => (
              <li key={i} className="text-sm text-neutral-200">
                <span className="font-semibold">{it.who}</span>
                <span className="text-neutral-500"> · {it.kind} · {it.stated ? "said" : "unstated"}: </span>
                {it.interest}
                {it.evidence && <span className="block pl-3 text-xs italic text-neutral-400">{it.evidence}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {!compact && report.positionShifts.length > 0 && (
        <Section title="How positions moved">
          <ul className="space-y-1">
            {report.positionShifts.map((s, i) => (
              <li key={i} className="text-sm text-neutral-200">
                <span className="font-semibold">{s.term}</span> ({s.who}): {s.from} → {s.to}
                {s.quote && (
                  <span className="block pl-3 text-xs italic text-neutral-400">
                    “{s.quote}”{!s.verified && <span className="ml-1 not-italic uppercase text-amber-500">not found</span>}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {report.assumptionsToChallenge.length > 0 && !compact && (
        <Section title="Rethink">
          <ul className="space-y-1">
            {report.assumptionsToChallenge.map((a, i) => (
              <li key={i} className="text-sm text-neutral-200">
                <span className="text-neutral-400">We assumed: </span>{a.assumption}
                <span className="block pl-3 text-xs text-amber-200/80">{a.challenge}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {report.retracted.length > 0 && (
        <Section title="No longer holds">
          <ul className="space-y-1">
            {report.retracted.map((r, i) => (
              <li key={i} className="text-xs text-neutral-400"><s>{r.title}</s>: {r.why}</li>
            ))}
          </ul>
        </Section>
      )}

      {!compact && report.evidenceGaps.length > 0 && (
        <Section title="The evidence doesn't show">
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-neutral-400">
            {report.evidenceGaps.map((g, i) => <li key={i}>{g}</li>)}
          </ul>
        </Section>
      )}

      <p className="mt-3 text-[11px] text-neutral-500">
        Read {report.wordsAnalyzed.toLocaleString("en-US")} words
        {sourcesUsed.hadBrief ? ", the prep brief" : ""}
        {sourcesUsed.documents ? `, ${sourcesUsed.documents} document passage${sourcesUsed.documents === 1 ? "" : "s"}` : ""}
        {sourcesUsed.pastMeetings ? ` and ${sourcesUsed.pastMeetings} earlier meeting${sourcesUsed.pastMeetings === 1 ? "" : "s"}` : ""}.
        {sourcesUsed.notes.length > 0 && ` ${sourcesUsed.notes.join(" ")}`}
      </p>
    </div>
  );
}
