"use client";

import React from "react";
import type { DealOutcome, DealTerm } from "@/types/agents";

const STATUS_STYLES: Record<DealTerm["status"], string> = {
  open: "bg-neutral-800 text-neutral-300",
  converging: "bg-sky-900/50 text-sky-300",
  agreed: "bg-emerald-900/50 text-emerald-300",
  stalled: "bg-amber-900/50 text-amber-300",
};

/** Where each term ended up when the meeting closed, and who gave ground on the way. */
export function FinalTerms({ deal }: { deal: DealOutcome }) {
  const { dealSheet, concessions } = deal;
  if (dealSheet.length === 0 && concessions.length === 0) return null;

  const agreed = dealSheet.filter(t => t.status === "agreed").length;
  const ours = concessions.filter(c => c.side === "us");
  const unpaid = ours.filter(c => !c.inReturn).length;
  const theirs = concessions.length - ours.length;

  return (
    <section aria-labelledby="final-terms-heading" className="bg-neutral-900 border border-neutral-800 rounded-xl p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
        <h3 id="final-terms-heading" className="text-sky-400 font-bold uppercase tracking-wide text-sm">Final Terms</h3>
        {dealSheet.length > 0 && (
          <span className="text-xs text-neutral-400">{agreed} of {dealSheet.length} agreed</span>
        )}
      </div>

      {dealSheet.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-neutral-500">
                <th className="py-2 pr-3 font-semibold">Term</th>
                <th className="py-2 pr-3 font-semibold">Our last position</th>
                <th className="py-2 pr-3 font-semibold">Their last position</th>
                <th className="py-2 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {dealSheet.map(t => (
                <tr key={t.term} className="border-t border-neutral-800 align-top">
                  <td className="py-2 pr-3 font-semibold text-neutral-100">{t.term}</td>
                  <td className="py-2 pr-3 text-neutral-300">{t.ourPosition || <span className="italic text-neutral-600">not stated</span>}</td>
                  <td className="py-2 pr-3 text-neutral-300">
                    {t.theirPosition || <span className="italic text-neutral-600">not stated</span>}
                    {t.theirPosition && t.theirSpeaker && <span className="text-neutral-500"> ({t.theirSpeaker})</span>}
                  </td>
                  <td className="py-2">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${STATUS_STYLES[t.status]}`}>{t.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {concessions.length > 0 && (
        <div className={dealSheet.length > 0 ? "mt-5 border-t border-neutral-800 pt-4" : ""}>
          <p className="text-sm text-neutral-300 mb-2">
            You gave {ours.length} concession{ours.length === 1 ? "" : "s"}
            {unpaid > 0 && <span className="text-amber-400"> ({unpaid} with nothing back)</span>}. They gave {theirs}.
          </p>
          <ul className="space-y-1 text-xs">
            {concessions.map(c => (
              <li key={c.id} className="text-neutral-400">
                <span className={c.side === "us" ? "text-indigo-400 font-semibold" : "text-neutral-300 font-semibold"}>
                  {c.side === "us" ? "We" : "They"}
                </span>{" "}
                moved on {c.term}: {c.from ? `${c.from} → ${c.to}` : c.to}
                <span className={c.inReturn ? "text-emerald-400" : "text-amber-400"}>
                  {c.inReturn ? ` (got: ${c.inReturn})` : " (nothing back)"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
