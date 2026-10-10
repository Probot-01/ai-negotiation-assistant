"use client";

import React from "react";
import type { CoachingDimension, CoachingScore } from "@/types/recap";

const LABELS: Record<CoachingDimension, string> = {
  plan: "Followed the plan",
  listening: "Questions and listening",
  anchoring: "Anchoring",
  trading: "Trading concessions",
  walkAway: "Walk-away discipline",
};

const tone = (score: number) => (score >= 4 ? "bg-emerald-500" : score === 3 ? "bg-sky-500" : "bg-amber-500");

/** How the meeting went against the plan: an overall score, five dimensions, and measured talk stats. */
export function CoachingScoreCard({ score }: { score: CoachingScore }) {
  return (
    <section className="border border-neutral-800 bg-neutral-900/50 rounded-xl p-5 shadow-lg">
      <div className="flex flex-wrap items-baseline justify-between gap-3 mb-4">
        <h3 className="text-neutral-300 font-bold uppercase tracking-wide text-sm">Coaching Score</h3>
        <p className="text-sm text-neutral-400">
          <span className="text-3xl font-bold text-white mr-1">{score.overall}</span>/ 100
        </p>
      </div>
      <ul className="space-y-3">
        {score.dimensions.map(d => (
          <li key={d.dimension}>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-neutral-200">{LABELS[d.dimension]}</span>
              <span className="text-neutral-400 tabular-nums">{d.score} / 5</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-neutral-800 overflow-hidden" aria-hidden="true">
              <div className={`h-full ${tone(d.score)}`} style={{ width: `${(d.score / 5) * 100}%` }} />
            </div>
            {d.evidence && <p className="mt-1 text-xs text-neutral-500">{d.evidence}</p>}
          </li>
        ))}
      </ul>
      <p className="mt-4 border-t border-neutral-800 pt-3 text-xs text-neutral-400">
        Measured: you talked {Math.round(score.talk.usShare * 100)}% of the time and asked {score.talk.questions} question
        {score.talk.questions === 1 ? "" : "s"} ({score.talk.openQuestions} open).
      </p>
    </section>
  );
}
