"use client";

import React from "react";
import type { ServiceIssue } from "@/lib/live/serviceStatus";

const STYLE: Record<ServiceIssue["level"], string> = {
  down: "bg-red-950/50 border-red-800 text-red-100",
  degraded: "bg-amber-950/40 border-amber-800/70 text-amber-100",
  info: "bg-sky-950/40 border-sky-800/70 text-sky-100",
};

const LABEL: Record<ServiceIssue["level"], string> = {
  down: "Not working",
  degraded: "Slowed down",
  info: "Heads up",
};

/**
 * One strip at the top of the live screen naming what is down (network, server, Deepgram,
 * Claude) and what still works. Disappears by itself once the service is back.
 */
export function ServiceBanner({
  issues,
  onResume,
  resumeDisabled,
}: {
  issues: ServiceIssue[];
  /** Shown on the "page reloaded" notice: starts listening again. */
  onResume?: () => void;
  resumeDisabled?: boolean;
}) {
  if (issues.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5 mb-3 shrink-0" data-testid="service-banner">
      {issues.map(issue => (
        <div
          key={issue.id}
          role={issue.level === "down" ? "alert" : "status"}
          data-issue={issue.id}
          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${STYLE[issue.level]}`}
        >
          <div className="min-w-0">
            <span className="mr-2 text-[10px] font-bold uppercase tracking-wider opacity-80">{LABEL[issue.level]}</span>
            <span className="font-semibold">{issue.title}</span>{" "}
            <span className="opacity-80">{issue.detail}</span>
          </div>
          {issue.id === "reloaded" && onResume && (
            <button
              onClick={onResume}
              disabled={resumeDisabled}
              className="shrink-0 rounded bg-green-500/20 px-3 py-1 text-xs font-bold uppercase text-green-400 hover:bg-green-500/30 disabled:opacity-60"
            >
              Start listening again
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
