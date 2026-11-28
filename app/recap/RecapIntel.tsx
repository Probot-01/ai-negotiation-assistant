"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useMeeting } from "@/lib/context/MeetingContext";
import { IntelReportView } from "@/components/intel/IntelReportView";
import type { IntelReport } from "@/types/intel";

/**
 * The final deep read on the recap page: the whole transcript, read against the brief,
 * documents and earlier meetings with this counterparty. Saved, so a refresh shows it again;
 * later meetings with the same counterparty build on it.
 */
export function RecapIntel() {
  const { meetingId, setup, strategy, research, fullTranscript, dealOutcome } = useMeeting();
  const [report, setReport] = useState<IntelReport | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);

  const generate = useCallback(async () => {
    if (!meetingId || !setup || !fullTranscript) return;
    setRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/intel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingId,
          mode: "final",
          transcript: fullTranscript,
          setup,
          strategy,
          research,
          dealSheet: dealOutcome?.dealSheet ?? [],
          concessions: dealOutcome?.concessions ?? [],
          people: dealOutcome?.people ?? [],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "The deep read failed.");
      setReport(data as IntelReport);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The deep read failed.");
    } finally {
      setRunning(false);
    }
  }, [meetingId, setup, strategy, research, fullTranscript, dealOutcome]);

  // Show the saved final read; make one only when there is none yet.
  useEffect(() => {
    if (!meetingId || checked) return;
    let cancelled = false;
    (async () => {
      const saved = await fetch(`/api/intel?meetingId=${encodeURIComponent(meetingId)}`)
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null);
      if (cancelled) return;
      setChecked(true);
      if (saved?.final) setReport(saved.final);
      else if (fullTranscript && fullTranscript.trim().split(/\s+/).length >= 40) void generate();
    })();
    return () => {
      cancelled = true;
    };
  }, [meetingId, checked, fullTranscript, generate]);

  if (!report && !running && !error) return null;

  return (
    <section className="rounded-xl border border-violet-900/40 bg-violet-950/10 p-6" data-testid="recap-intel">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <div>
          <h3 className="text-xl font-bold text-violet-200">Negotiation intelligence</h3>
          <p className="text-xs text-neutral-500">
            What a simple reading of the transcript would miss, checked against your brief, documents and earlier meetings. Facts are kept apart from inferences.
          </p>
        </div>
        <button
          onClick={() => void generate()}
          disabled={running}
          className="shrink-0 rounded bg-violet-900/50 px-3 py-1.5 text-xs text-violet-100 hover:bg-violet-800/60 disabled:opacity-50"
        >
          {running ? "Reading…" : report ? "Read again" : "Try again"}
        </button>
      </div>
      {error && <p role="alert" className="mb-2 text-sm text-amber-300">{error}</p>}
      {report ? (
        <IntelReportView report={report} />
      ) : running ? (
        <p className="text-sm italic text-neutral-500">Reading the whole meeting against everything on record. This takes up to a minute.</p>
      ) : null}
    </section>
  );
}
