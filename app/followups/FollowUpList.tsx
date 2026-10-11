"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { FollowUp } from "@/types/followup";

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: FollowUp[] };

/** The user's local date as YYYY-MM-DD. */
const localToday = () => new Date().toLocaleDateString("en-CA");

function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function formatDue(ymd: string): string {
  if (!ymd) return "No date";
  const d = new Date(`${ymd}T00:00:00`);
  return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

/** Overdue, this week, later, no date, done: the order someone chasing follow-ups reads them in. */
export function groupFollowUps(items: FollowUp[], today: string) {
  const weekEnd = addDays(today, 7);
  const open = items.filter(f => f.status === "open");
  return [
    { key: "overdue", title: "Overdue", items: open.filter(f => f.dueDate && f.dueDate < today) },
    { key: "soon", title: "Due in the next 7 days", items: open.filter(f => f.dueDate && f.dueDate >= today && f.dueDate <= weekEnd) },
    { key: "later", title: "Later", items: open.filter(f => f.dueDate && f.dueDate > weekEnd) },
    { key: "undated", title: "No date agreed", items: open.filter(f => !f.dueDate) },
    { key: "done", title: "Done", items: items.filter(f => f.status === "done") },
  ];
}

function NudgeDraft({ item, today }: { item: FollowUp; today: string }) {
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const makeDraft = async () => {
    setState("loading");
    try {
      const res = await fetch("/api/followups/nudge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meetingId: item.meetingId, id: item.id, today }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not draft the reminder");
      setDraft(data.draft);
      setState("idle");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not draft the reminder");
      setState("error");
    }
  };

  const copy = async () => {
    await navigator.clipboard.writeText(draft);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (!draft) {
    return (
      <div className="mt-2">
        <button
          type="button"
          onClick={makeDraft}
          disabled={state === "loading"}
          className="rounded bg-neutral-800 px-2.5 py-1 text-xs text-neutral-200 hover:bg-neutral-700 disabled:opacity-60"
        >
          {state === "loading" ? "Drafting…" : "Draft a reminder email"}
        </button>
        {state === "error" && <p role="alert" className="mt-1 text-xs text-rose-400">{error}</p>}
      </div>
    );
  }
  return (
    <div className="mt-2 space-y-2">
      <textarea
        aria-label={`Reminder email for: ${item.task}`}
        value={draft}
        onChange={e => setDraft(e.target.value)}
        rows={8}
        className="w-full rounded border border-neutral-800 bg-neutral-950 p-3 font-mono text-xs text-neutral-200 outline-none focus:border-indigo-500"
      />
      <button type="button" onClick={copy} className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-indigo-500">
        {copied ? "Copied ✓" : "Copy email"}
      </button>
    </div>
  );
}

function FollowUpRow({ item, today, onToggle }: { item: FollowUp; today: string; onToggle: (item: FollowUp) => void }) {
  const done = item.status === "done";
  const overdue = !done && item.dueDate !== "" && item.dueDate < today;
  return (
    <li className="rounded-lg border border-neutral-800 bg-neutral-900/60 p-3">
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={done}
          onChange={() => onToggle(item)}
          aria-label={`Done: ${item.task}`}
          className="mt-1 h-4 w-4 accent-indigo-500"
        />
        <div className="min-w-0 flex-1">
          <p className={done ? "text-neutral-500 line-through" : "text-neutral-100"}>{item.task}</p>
          <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-neutral-400">
            <span className={item.side === "them" ? "text-amber-300" : "text-indigo-300"}>
              {item.side === "them" ? "They owe" : "You owe"}
              {item.owner ? ` · ${item.owner}` : ""}
            </span>
            <span className={overdue ? "font-semibold text-rose-400" : ""}>{formatDue(item.dueDate)}</span>
            <span className="text-neutral-500">{item.meetingName}</span>
          </p>
          {!done && item.side === "them" && <NudgeDraft item={item} today={today} />}
        </div>
      </div>
    </li>
  );
}

/** Everything people agreed to do after past meetings, to tick off or chase. */
export function FollowUpList() {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [updateError, setUpdateError] = useState("");
  const today = localToday();

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/followups");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load follow-ups");
      setState({ status: "ready", items: data.followUps });
    } catch (err) {
      setState({ status: "error", message: err instanceof Error ? err.message : "Could not load follow-ups" });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toggle = async (item: FollowUp) => {
    const status = item.status === "done" ? "open" : "done";
    setUpdateError("");
    // Tick at once; put it back if the server says no.
    setState(s => (s.status === "ready" ? { ...s, items: s.items.map(f => (f.id === item.id ? { ...f, status } : f)) } : s));
    const res = await fetch("/api/followups", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ meetingId: item.meetingId, id: item.id, status }),
    }).catch(() => null);
    if (!res?.ok) {
      setUpdateError("Could not save that change. Please try again.");
      setState(s => (s.status === "ready" ? { ...s, items: s.items.map(f => (f.id === item.id ? item : f)) } : s));
    }
  };

  if (state.status === "loading") return <p className="text-sm text-neutral-500">Loading follow-ups…</p>;
  if (state.status === "error") return <p role="alert" className="text-sm text-rose-400">{state.message}</p>;
  if (state.items.length === 0) {
    return <p className="text-sm text-neutral-400">Nothing yet. Action items from each meeting&apos;s recap show up here.</p>;
  }

  return (
    <div className="space-y-8">
      {updateError && <p role="alert" className="text-sm text-rose-400">{updateError}</p>}
      {groupFollowUps(state.items, today)
        .filter(g => g.items.length > 0)
        .map(group => (
          <section key={group.key} aria-labelledby={`followups-${group.key}`}>
            <h2
              id={`followups-${group.key}`}
              className={`mb-3 text-sm font-bold uppercase tracking-wide ${group.key === "overdue" ? "text-rose-400" : "text-neutral-400"}`}
            >
              {group.title} ({group.items.length})
            </h2>
            <ul className="space-y-2">
              {group.items.map(item => (
                <FollowUpRow key={`${item.meetingId}:${item.id}`} item={item} today={today} onToggle={toggle} />
              ))}
            </ul>
          </section>
        ))}
    </div>
  );
}
