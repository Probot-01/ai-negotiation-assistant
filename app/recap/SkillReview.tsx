"use client";

import React from "react";
import type { SkillReviewItem, SkillVerdict } from "@/types/recap";
import { BOOKS, TECHNIQUES } from "@/lib/prompts/playbook";

const VERDICTS: Record<SkillVerdict, { label: string; className: string }> = {
  used_well: { label: "Used well", className: "bg-emerald-900/40 text-emerald-300 border-emerald-800" },
  missed: { label: "Missed", className: "bg-amber-900/40 text-amber-300 border-amber-800" },
  backfired: { label: "Backfired", className: "bg-rose-900/40 text-rose-300 border-rose-800" },
};

/** Negotiation skills our side used, missed or misused, each with a better line for next time. */
export function SkillReview({ items }: { items: SkillReviewItem[] }) {
  if (items.length === 0) return null;
  return (
    <section className="border border-neutral-800 bg-neutral-900/50 rounded-xl p-5 shadow-lg" data-testid="skill-review">
      <h3 className="text-neutral-300 font-bold uppercase tracking-wide text-sm mb-4">Negotiation Skills</h3>
      <ul className="space-y-4">
        {items.map((item, i) => {
          const technique = TECHNIQUES[item.technique];
          const verdict = VERDICTS[item.verdict];
          return (
            <li key={i} className="border-t border-neutral-800 pt-3 first:border-t-0 first:pt-0">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className={`px-2 py-0.5 rounded border text-xs ${verdict.className}`}>{verdict.label}</span>
                <span className="font-semibold text-neutral-100">{technique.label}</span>
                <span className="text-xs text-neutral-500">{BOOKS[technique.book].title}</span>
              </div>
              <p className="mt-1 text-sm text-neutral-400">{item.moment}</p>
              {item.betterLine && (
                <p className="mt-1 text-sm text-indigo-200">
                  <span className="text-neutral-500">{item.verdict === "used_well" ? "Keep saying: " : "Next time: "}</span>
                  {item.betterLine}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
