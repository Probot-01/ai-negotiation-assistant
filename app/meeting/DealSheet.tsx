"use client";

import React, { useEffect, useRef, useState } from "react";
import type { Concession, DealTerm } from "@/types/agents";

/** How long a term stays highlighted after it changes. */
const HIGHLIGHT_MS = 12000;

const STATUS_STYLES: Record<DealTerm["status"], string> = {
  open: "bg-neutral-800 text-neutral-300",
  converging: "bg-sky-900/50 text-sky-300",
  agreed: "bg-emerald-900/50 text-emerald-300",
  stalled: "bg-amber-900/50 text-amber-300",
};

/** True when our last two concessions both got nothing back. */
export function isGivingOneWay(concessions: Concession[]): boolean {
  const ours = concessions.filter(c => c.side === "us").slice(-2);
  return ours.length === 2 && ours.every(c => !c.inReturn);
}

/** Live list of negotiated terms with each side's latest position, plus a concession log. */
export function DealSheet({
  terms,
  concessions,
  nameOfVoice = () => undefined,
}: {
  terms: DealTerm[];
  concessions: Concession[];
  /** The name the user gave a voice on their side, if any. */
  nameOfVoice?: (voice: string | undefined) => string | undefined;
}) {
  const [tab, setTab] = useState<"terms" | "concessions">("terms");
  const seenRef = useRef<Map<string, string>>(new Map());
  const [highlighted, setHighlighted] = useState<Set<string>>(new Set());

  useEffect(() => {
    const changed: string[] = [];
    for (const t of terms) {
      if (seenRef.current.get(t.term) !== t.updatedAt) changed.push(t.term);
      seenRef.current.set(t.term, t.updatedAt);
    }
    if (changed.length === 0) return;
    setHighlighted(prev => new Set([...Array.from(prev), ...changed]));
    const timer = setTimeout(() => {
      setHighlighted(prev => {
        const next = new Set(prev);
        changed.forEach(term => next.delete(term));
        return next;
      });
    }, HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [terms]);

  const agreed = terms.filter(t => t.status === "agreed").length;
  const ourGiven = concessions.filter(c => c.side === "us");
  const ourUnpaid = ourGiven.filter(c => !c.inReturn).length;
  const theirGiven = concessions.length - ourGiven.length;
  const oneWay = isGivingOneWay(concessions);

  return (
    <div className="flex-1 min-h-[150px] border border-sky-900/30 rounded-xl bg-sky-950/10 flex flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-2 p-2 pl-3 border-b border-sky-900/30 bg-sky-950/20">
        <div className="flex gap-1" role="tablist">
          {(["terms", "concessions"] as const).map(t => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`rounded px-2 py-1 text-sm font-semibold ${tab === t ? "bg-sky-900/50 text-sky-200" : "text-sky-400/70 hover:text-sky-300"}`}
            >
              {t === "terms" ? "Deal Sheet" : `Concessions${concessions.length ? ` (${concessions.length})` : ""}`}
            </button>
          ))}
        </div>
        {tab === "terms" && terms.length > 0 && (
          <span className="text-xs text-sky-400/80">{agreed} of {terms.length} agreed</span>
        )}
      </div>
      {oneWay && (
        <p role="alert" className="border-b border-amber-900/50 bg-amber-950/40 px-3 py-1.5 text-xs font-medium text-amber-200">
          You&apos;ve made two concessions in a row with nothing back. Ask for something before giving more.
        </p>
      )}
      {tab === "concessions" ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar">
          {concessions.length === 0 ? (
            <p className="text-neutral-600 text-sm italic">Concessions appear here when either side moves on a term.</p>
          ) : (
            <>
              <p className="text-xs text-neutral-400">
                You gave {ourGiven.length}{ourUnpaid ? ` (${ourUnpaid} with nothing back)` : ""}. They gave {theirGiven}.
              </p>
              {[...concessions].reverse().map(c => (
                <div key={c.id} className="rounded-lg border border-neutral-800 bg-neutral-900/40 p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-semibold text-neutral-100 text-sm truncate">{c.term}</span>
                    <span className={`shrink-0 text-[10px] font-bold uppercase ${c.side === "us" ? "text-indigo-400" : "text-neutral-400"}`}>
                      {c.side === "us" ? "We gave" : `${nameOfVoice(c.voice) ?? "They"} gave`}
                    </span>
                  </div>
                  <p className="text-neutral-300">{c.from ? `${c.from} → ${c.to}` : c.to}</p>
                  <p className={c.inReturn ? "text-emerald-400 mt-0.5" : "text-amber-400 mt-0.5"}>
                    {c.inReturn ? `In return: ${c.inReturn}` : "Nothing in return"}
                  </p>
                </div>
              ))}
            </>
          )}
        </div>
      ) : (
      <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar">
        {terms.length === 0 ? (
          <p className="text-neutral-600 text-sm italic">Terms appear here as each side states a position.</p>
        ) : (
          terms.map(t => (
            <div
              key={t.term}
              className={`rounded-lg border p-2.5 text-sm transition-colors duration-700 ${
                highlighted.has(t.term) ? "border-sky-500/70 bg-sky-900/30" : "border-neutral-800 bg-neutral-900/40"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="font-semibold text-neutral-100 truncate">{t.term}</span>
                <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${STATUS_STYLES[t.status]}`}>
                  {t.status}
                </span>
              </div>
              <div className="grid grid-cols-[3rem_1fr] gap-x-2 gap-y-0.5 text-xs">
                <span className="text-indigo-400 font-bold uppercase text-[10px] pt-px">Us</span>
                <span className="text-neutral-300">{t.ourPosition || <span className="text-neutral-600 italic">not stated</span>}</span>
                <span className="text-neutral-400 font-bold uppercase text-[10px] pt-px">Them</span>
                <span className="text-neutral-300">
                  {t.theirPosition || <span className="text-neutral-600 italic">not stated</span>}
                  {t.theirPosition && t.theirSpeaker && <span className="text-neutral-500"> ({t.theirSpeaker})</span>}
                </span>
              </div>
            </div>
          ))
        )}
      </div>
      )}
    </div>
  );
}
