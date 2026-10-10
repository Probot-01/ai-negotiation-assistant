"use client";

import React, { useMemo } from "react";
import { computeTalkStats, type SpokenLine } from "@/lib/agents/talkStats";

/** Slim strip under the transcript: talk ratio, questions asked, and a nudge when you dominate. */
export function TalkTimeCoach({ lines }: { lines: SpokenLine[] }) {
  const stats = useMemo(() => computeTalkStats(lines), [lines]);
  if (stats.total === 0) return null;

  const usPct = Math.round(stats.usShare * 100);
  return (
    <div className="border-t border-neutral-800 bg-neutral-900/60 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-neutral-400">
        <div className="flex items-center gap-2 min-w-[160px] flex-1">
          <span className="text-indigo-300 font-semibold">You {usPct}%</span>
          <div className="h-1.5 flex-1 rounded-full bg-neutral-700 overflow-hidden" aria-hidden="true">
            <div className="h-full bg-indigo-500" style={{ width: `${usPct}%` }} />
          </div>
          <span>Them {100 - usPct}%</span>
        </div>
        <span>
          Your questions: <span className="text-neutral-200 font-semibold">{stats.questions}</span>
          {stats.questions > 0 && <> ({stats.openQuestions} open)</>}
        </span>
      </div>
      {stats.dominating && (
        <p role="status" className="mt-1.5 text-amber-300">
          You&apos;ve done most of the talking lately. Ask an open question and let them answer.
        </p>
      )}
    </div>
  );
}
