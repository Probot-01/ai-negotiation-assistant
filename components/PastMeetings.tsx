"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { PastMeetingSummary } from "@/app/api/meetings/route";

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; meetings: PastMeetingSummary[] };

const OUTCOME_STYLES: Record<string, string> = {
  Yes: "badge-success",
  Partially: "badge-warning",
  No: "badge-danger",
};

const OUTCOME_LABELS: Record<string, string> = {
  Yes: "Goal met",
  Partially: "Goal partly met",
  No: "Goal not met",
};

function formatDate(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export default function PastMeetings() {
  const [state, setState] = useState<LoadState>({ status: "loading" });

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const res = await fetch("/api/meetings", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      setState({ status: "ready", meetings: data.meetings ?? [] });
    } catch (err) {
      setState({ status: "error", message: err instanceof Error ? err.message : "Could not load past meetings" });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section aria-labelledby="past-meetings-heading" className="mb-12">
      <h2 id="past-meetings-heading" className="mb-4 text-xl">Past meetings</h2>

      {state.status === "loading" && (
        <div className="surface space-y-3" role="status" aria-live="polite">
          <span className="sr-only">Loading past meetings…</span>
          {[0, 1].map((i) => (
            <div key={i} className="h-12 animate-pulse rounded-md bg-neutral-800/60" aria-hidden="true" />
          ))}
        </div>
      )}

      {state.status === "error" && (
        <div className="surface flex flex-wrap items-center justify-between gap-3" role="alert">
          <p className="text-sm text-red-300">Couldn&apos;t load past meetings: {state.message}</p>
          <button type="button" onClick={() => void load()} className="btn btn-secondary text-sm">
            Try again
          </button>
        </div>
      )}

      {state.status === "ready" && state.meetings.length === 0 && (
        <div className="surface text-sm">
          <p>
            No past meetings yet. After a meeting, open the recap and log how it went; it will show up here.
          </p>
          <Link href="/setup" className="mt-3 inline-block font-semibold text-indigo-300">
            Set up your first meeting →
          </Link>
        </div>
      )}

      {state.status === "ready" && state.meetings.length > 0 && (
        <ul className="surface divide-y divide-neutral-800 p-0">
          {state.meetings.map((m) => (
            <li key={m.meetingId} className="flex flex-col gap-1 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
              <div className="min-w-0">
                <p className="truncate font-medium text-neutral-100">
                  {m.counterpartyCompany || "Unnamed counterparty"}
                  {m.meetingTopic && <span className="font-normal text-neutral-400"> · {m.meetingTopic}</span>}
                </p>
                {m.finalOutcome && <p className="truncate text-sm">{m.finalOutcome}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-3 text-xs text-neutral-400">
                {m.achievedGoal && (
                  <span className={`badge ${OUTCOME_STYLES[m.achievedGoal] ?? "badge-accent"}`}>
                    {OUTCOME_LABELS[m.achievedGoal] ?? m.achievedGoal}
                  </span>
                )}
                <time dateTime={m.timestamp}>{formatDate(m.timestamp)}</time>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
