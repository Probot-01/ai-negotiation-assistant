"use client";

import React, { useState } from "react";
import type { WalkAwayStatus } from "@/types/agents";

interface WalkAwayAlertProps {
  status: WalkAwayStatus | null;
  /** The walk-away condition from setup, shown until the coach has assessed an offer. */
  condition: string;
}

/**
 * Always-visible strip at the top of the live panel. Quiet while the offer is safe or unknown,
 * amber when it approaches the walk-away point, and a loud red banner once it crosses it.
 * Acknowledging the red banner shrinks it until the level changes again.
 */
export function WalkAwayAlert({ status, condition }: WalkAwayAlertProps) {
  const [acknowledgedAt, setAcknowledgedAt] = useState<string | null>(null);
  const level = status?.level ?? "unknown";
  const limit = status?.ourLimit || condition;

  if (!limit && level === "unknown") return null;

  if (level === "crossed" && acknowledgedAt !== status?.updatedAt) {
    return (
      <div role="alert" className="mb-4 shrink-0 rounded-lg border-2 border-red-500 bg-red-950/60 p-4 shadow-lg shadow-red-900/40">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-red-400">
              <span className="h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse" />
              Walk-away point crossed
            </span>
            <p className="mt-1 text-lg font-semibold text-red-50">
              {status?.theirOffer ? <>They offered {status.theirOffer}.</> : "Their offer is past your limit."}{" "}
              Your walk-away is {limit}.
            </p>
            {status?.explanation && <p className="mt-1 text-sm text-red-200">{status.explanation}</p>}
            <p className="mt-2 text-sm text-red-300">Don&apos;t accept this. Restate your limit, or end the discussion on this term.</p>
          </div>
          <button
            onClick={() => setAcknowledgedAt(status?.updatedAt ?? null)}
            className="shrink-0 rounded bg-red-500/20 px-3 py-1 text-xs font-bold uppercase text-red-200 hover:bg-red-500/30"
          >
            Got it
          </button>
        </div>
      </div>
    );
  }

  const styles = {
    crossed: "border-red-700 bg-red-950/40 text-red-200",
    approaching: "border-amber-500 bg-amber-950/40 text-amber-100",
    safe: "border-emerald-900/60 bg-emerald-950/20 text-emerald-300",
    unknown: "border-neutral-800 bg-neutral-900/50 text-neutral-400",
  }[level];

  const label = {
    crossed: "Walk-away crossed",
    approaching: "Approaching walk-away",
    safe: "Above walk-away",
    unknown: "Walk-away",
  }[level];

  return (
    <div
      role={level === "approaching" ? "alert" : "status"}
      className={`mb-4 shrink-0 rounded-lg border px-3 py-2 text-sm ${styles} ${level === "approaching" ? "border-l-4 font-medium" : ""}`}
    >
      <span className="mr-2 text-[10px] font-bold uppercase tracking-wider">{label}</span>
      {level === "unknown" ? (
        <span>{limit}. No offer on it yet.</span>
      ) : (
        <span>
          {status?.theirOffer ? `They're at ${status.theirOffer}; ` : ""}your limit is {limit}.
          {level === "approaching" && status?.explanation ? ` ${status.explanation}` : ""}
        </span>
      )}
    </div>
  );
}
