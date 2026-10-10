"use client";

import React from "react";
import type { RehearsalFeedback, RehearsalMoment } from "@/types/rehearsal";

function scoreColor(score: number) {
  if (score >= 8) return "text-emerald-400 border-emerald-700";
  if (score >= 5) return "text-amber-300 border-amber-700";
  return "text-rose-400 border-rose-800";
}

function Moment({ moment, tone }: { moment: RehearsalMoment; tone: "good" | "fix" }) {
  return (
    <li className="p-3 rounded-lg bg-neutral-950 border border-neutral-800">
      <div className="text-xs text-neutral-500 mb-1">Turn {moment.turn}</div>
      <p className="italic text-neutral-300">&ldquo;{moment.whatYouSaid}&rdquo;</p>
      <p className="mt-1.5">{moment.assessment}</p>
      {tone === "fix" && moment.betterLine && (
        <p className="mt-2 text-emerald-300">
          <span className="text-xs font-semibold uppercase tracking-wider text-emerald-500">Try: </span>
          {moment.betterLine}
        </p>
      )}
    </li>
  );
}

export function RehearsalFeedbackView({
  feedback,
  onPracticeAgain,
}: {
  feedback: RehearsalFeedback;
  onPracticeAgain: () => void;
}) {
  return (
    <section className="max-w-3xl mx-auto mt-6 p-5 rounded-xl border border-neutral-800 bg-neutral-900/60 text-sm space-y-5">
      <div className="flex items-start gap-4">
        <div
          className={`shrink-0 w-16 h-16 rounded-full border-2 flex flex-col items-center justify-center ${scoreColor(feedback.score)}`}
        >
          <span className="text-2xl font-bold leading-none">{feedback.score}</span>
          <span className="text-[10px] opacity-70">/ 10</span>
        </div>
        <div>
          <h2 className="text-lg font-bold text-white">How you did</h2>
          <p className="text-neutral-300 leading-relaxed">{feedback.summary}</p>
        </div>
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        <div className="p-3 rounded-lg border border-indigo-900/60 bg-indigo-950/20">
          <div className="text-xs font-semibold uppercase tracking-wider text-indigo-400 mb-1">Goal</div>
          <p>{feedback.goalProgress}</p>
        </div>
        <div
          className={`p-3 rounded-lg border ${
            feedback.walkAwayHeld ? "border-emerald-900/60 bg-emerald-950/20" : "border-rose-900/60 bg-rose-950/20"
          }`}
        >
          <div
            className={`text-xs font-semibold uppercase tracking-wider mb-1 ${
              feedback.walkAwayHeld ? "text-emerald-400" : "text-rose-400"
            }`}
          >
            {feedback.walkAwayHeld ? "Walk-away point held" : "Walk-away point crossed"}
          </div>
          <p>{feedback.walkAwayNote}</p>
        </div>
      </div>

      {feedback.improvements.length > 0 && (
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-rose-400 mb-2">What to fix</h3>
          <ul className="space-y-2">
            {feedback.improvements.map((m, i) => (
              <Moment key={i} moment={m} tone="fix" />
            ))}
          </ul>
        </div>
      )}

      {feedback.strengths.length > 0 && (
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400 mb-2">What worked</h3>
          <ul className="space-y-2">
            {feedback.strengths.map((m, i) => (
              <Moment key={i} moment={m} tone="good" />
            ))}
          </ul>
        </div>
      )}

      {feedback.concessions.length > 0 && (
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-amber-400 mb-2">Concessions you made</h3>
          <ul className="space-y-1 list-disc list-inside">
            {feedback.concessions.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </div>
      )}

      {feedback.nextTime.length > 0 && (
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-400 mb-2">Next time</h3>
          <ul className="space-y-1 list-disc list-inside">
            {feedback.nextTime.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>
      )}

      <button
        onClick={onPracticeAgain}
        className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
      >
        Practise again
      </button>
    </section>
  );
}
