"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { CounterpartyHistory } from "@/lib/counterparty/history";

const OUTCOME_LABELS: Record<string, { label: string; style: string }> = {
  Yes: { label: "Goal met", style: "badge-success" },
  Partially: { label: "Goal partly met", style: "badge-warning" },
  No: { label: "Goal not met", style: "badge-danger" },
};

function formatDate(iso: string) {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/**
 * What happened in earlier meetings with this counterparty. Renders nothing when there are none,
 * or when the history can't be loaded (it is a bonus, never a blocker for the brief).
 */
export default function CounterpartyHistoryPanel({ company, meetingId }: { company: string; meetingId?: string | null }) {
  const [history, setHistory] = useState<CounterpartyHistory | null>(null);

  useEffect(() => {
    if (!company.trim()) return;
    let cancelled = false;
    const params = new URLSearchParams({ company });
    if (meetingId) params.set("exclude", meetingId);
    fetch(`/api/counterparty?${params}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setHistory(data?.history ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [company, meetingId]);

  if (!history) return null;

  const last = history.meetings[0];
  const outcome = OUTCOME_LABELS[last.achievedGoal];
  const { delivered, total } = history.theirTrackRecord;
  const times = history.meetings.length === 1 ? "once" : `${history.meetings.length} times`;

  return (
    <section aria-labelledby="counterparty-history-heading" className="mb-8 rounded-xl border border-indigo-900/60 bg-indigo-950/20 p-4" data-testid="counterparty-history">
      <h3 id="counterparty-history-heading" className="text-sm font-bold uppercase tracking-wider text-indigo-300">
        Your history with {history.company}
      </h3>
      <p className="mt-2 text-sm text-neutral-300">
        You&apos;ve met them {times} before
        {history.contacts.length > 0 && <> ({history.contacts.join(", ")})</>}.
        {total > 0 && (
          <>
            {" "}
            They delivered {delivered} of {total} thing{total === 1 ? "" : "s"} they promised.
          </>
        )}
      </p>

      <div className="mt-4 text-sm">
        <div className="flex flex-wrap items-center gap-2 text-neutral-400">
          <span className="font-semibold text-neutral-200">Last meeting</span>
          {last.date && <time dateTime={last.date}>{formatDate(last.date)}</time>}
          {last.meetingTopic && <span>· {last.meetingTopic}</span>}
          {outcome && <span className={`badge ${outcome.style}`}>{outcome.label}</span>}
        </div>
        {last.finalOutcome && <p className="mt-2 text-neutral-300">{last.finalOutcome}</p>}
        {(last.lessonsLearned || last.whatToImprove) && (
          <p className="mt-2 text-neutral-300">
            <span className="font-semibold text-amber-300">Do differently: </span>
            {last.lessonsLearned || last.whatToImprove}
          </p>
        )}
        {last.whatWorked && (
          <p className="mt-2 text-neutral-300">
            <span className="font-semibold text-emerald-300">Worked: </span>
            {last.whatWorked}
          </p>
        )}
      </div>

      {(history.openFromThem.length > 0 || history.openFromUs.length > 0) && (
        <div className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
          {history.openFromThem.length > 0 && (
            <div>
              <h4 className="text-xs font-bold uppercase text-neutral-400">Still owed by them</h4>
              <ul className="mt-1 space-y-1">
                {history.openFromThem.slice(0, 5).map((f) => (
                  <li key={`${f.meetingId}:${f.id}`} className="text-neutral-300">
                    • {f.task}
                    {f.dueDate && <span className="text-neutral-500"> (due {formatDate(f.dueDate)})</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {history.openFromUs.length > 0 && (
            <div>
              <h4 className="text-xs font-bold uppercase text-neutral-400">Still owed by you</h4>
              <ul className="mt-1 space-y-1">
                {history.openFromUs.slice(0, 5).map((f) => (
                  <li key={`${f.meetingId}:${f.id}`} className="text-neutral-300">
                    • {f.task}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <Link href="/followups" className="mt-4 inline-block text-xs font-semibold text-indigo-300 hover:text-indigo-200">
        All follow-ups →
      </Link>
    </section>
  );
}
