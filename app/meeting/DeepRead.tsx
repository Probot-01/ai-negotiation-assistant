"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useMeeting } from "@/lib/context/MeetingContext";
import { IntelReportView } from "@/components/intel/IntelReportView";
import { AUTO_INTERVAL_MS, MANUAL_MIN_WORDS, shouldAutoRead } from "@/lib/intel/cadence";
import type { IntelReport } from "@/types/intel";
import type { Concession, DealTerm, PersonRead } from "@/types/agents";

const AUTO_KEY = "negoiq:deepReadAuto";
const TICK_MS = 15_000;
/** Wait after a failed read before an automatic retry. */
const FAILURE_HOLD_MS = 90_000;

function readAutoSetting(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) !== "off";
  } catch {
    return true;
  }
}

function agoText(iso: string, now: number): string {
  const mins = Math.floor((now - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(mins) || mins < 1) return "just now";
  return mins === 1 ? "1 min ago" : `${mins} min ago`;
}

const countWords = (text: string) => (text.trim().match(/\S+/g) ?? []).length;

/**
 * The deep read in the live meeting: every few minutes, a Sonnet pass over the whole
 * transcript so far, connected to the brief, documents and earlier meetings. The live coach
 * answers the last few sentences; this looks for what only shows across all of them.
 */
export function DeepRead({
  transcript,
  isListening,
  dealSheet,
  concessions,
  people,
}: {
  /** The transcript so far, one "Me: ..." / "Counterparty: ..." line per segment. */
  transcript: string;
  isListening: boolean;
  dealSheet: DealTerm[];
  concessions: Concession[];
  people: PersonRead[];
}) {
  const { meetingId, setup, strategy, research } = useMeeting();
  const [report, setReport] = useState<IntelReport | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const lastReadAt = useRef(0);
  const wordsAtLastRead = useRef(0);
  const holdUntil = useRef(0);
  const words = countWords(transcript);

  useEffect(() => setAuto(readAutoSetting()), []);

  // The last read of this meeting, so a reload doesn't lose it (or pay for a new one).
  useEffect(() => {
    if (!meetingId) return;
    let cancelled = false;
    fetch(`/api/intel?meetingId=${encodeURIComponent(meetingId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((saved) => {
        const live: IntelReport | undefined = saved?.live;
        if (cancelled || !live) return;
        setReport((current) => current ?? live);
        lastReadAt.current = Date.parse(live.generatedAt) || 0;
        wordsAtLastRead.current = live.wordsAnalyzed;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [meetingId]);

  // The latest inputs, so the timer and button always send what is on screen now.
  const latest = useRef({ transcript, dealSheet, concessions, people, words });
  latest.current = { transcript, dealSheet, concessions, people, words };

  const runRead = useCallback(async () => {
    if (!meetingId || !setup) return;
    const sent = latest.current;
    setRunning(true);
    setError(null);
    const previousReadAt = lastReadAt.current;
    lastReadAt.current = Date.now();
    // A failed read doesn't count as one, so the next try isn't held back a whole interval.
    const failed = () => {
      lastReadAt.current = previousReadAt;
    };
    try {
      const res = await fetch("/api/intel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingId,
          mode: "live",
          transcript: sent.transcript,
          setup,
          strategy,
          research,
          dealSheet: sent.dealSheet,
          concessions: sent.concessions,
          people: sent.people,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.tooSoon && typeof data.retryAfterMs === "number") holdUntil.current = Date.now() + data.retryAfterMs;
        else holdUntil.current = Date.now() + FAILURE_HOLD_MS;
        failed();
        // "Already running" means a read is on its way; nothing to show.
        if (!data.busy && !data.tooSoon) setError(data.error || "The deep read failed.");
        return;
      }
      setReport(data as IntelReport);
      wordsAtLastRead.current = sent.words;
    } catch {
      failed();
      holdUntil.current = Date.now() + FAILURE_HOLD_MS;
      setError("Couldn't reach the server for the deep read.");
    } finally {
      setRunning(false);
    }
  }, [meetingId, setup, strategy, research]);

  const runningRef = useRef(running);
  runningRef.current = running;
  useEffect(() => {
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      const due = shouldAutoRead({
        auto,
        listening: isListening,
        running: runningRef.current,
        words: latest.current.words,
        wordsAtLastRead: wordsAtLastRead.current,
        lastReadAt: lastReadAt.current,
        holdUntil: holdUntil.current,
        now: t,
      });
      if (due) void runRead();
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [auto, isListening, runRead]);

  const toggleAuto = () => {
    setAuto((a) => {
      try {
        localStorage.setItem(AUTO_KEY, a ? "off" : "on");
      } catch {}
      return !a;
    });
  };

  const autoOn = auto && AUTO_INTERVAL_MS > 0;
  return (
    <div
      className={`${collapsed ? "shrink-0" : "flex-1 min-h-[120px]"} flex flex-col overflow-hidden rounded-xl border border-violet-900/40 bg-violet-950/10`}
      data-testid="deep-read"
    >
      <div className="flex items-center justify-between gap-2 border-b border-violet-900/30 px-3 py-2">
        <button onClick={() => setCollapsed((c) => !c)} className="flex items-baseline gap-2 text-left" aria-expanded={!collapsed}>
          <h3 className="font-semibold text-violet-300">Deep read</h3>
          <span className="text-[11px] text-violet-400/70">
            {running ? "Reading the whole meeting…" : report ? `Updated ${agoText(report.generatedAt, now)}` : "Looks across the whole meeting and earlier ones"}
          </span>
        </button>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-[11px] text-violet-400/80" title={`A new read about every ${Math.round(AUTO_INTERVAL_MS / 60_000)} minutes while listening, when there's enough new talk.`}>
            <input type="checkbox" checked={autoOn} disabled={AUTO_INTERVAL_MS <= 0} onChange={toggleAuto} className="accent-violet-500" />
            Auto
          </label>
          <button
            onClick={() => void runRead()}
            disabled={running || words < MANUAL_MIN_WORDS}
            title={words < MANUAL_MIN_WORDS ? "Needs a little more conversation first." : "Read the whole meeting now"}
            className="rounded bg-violet-900/50 px-2 py-1 text-xs text-violet-100 hover:bg-violet-800/60 disabled:opacity-50"
          >
            {running ? "Reading…" : "Read now"}
          </button>
        </div>
      </div>
      {!collapsed && (
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-3">
          {error && <p role="alert" className="mb-2 text-xs text-amber-300">{error}</p>}
          {report ? (
            <IntelReportView report={report} compact />
          ) : (
            <p className="text-sm italic text-neutral-600">
              {autoOn ? "The first read runs after about two minutes of conversation." : "Press Read now for a read of the meeting so far."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
