"use client";

import React, { useEffect, useRef, useState } from "react";
import { formatUsd, meetingCost } from "@/lib/live/cost";

/** How often the Claude total is fetched while the meeting screen is open. */
const REFRESH_MS = 30_000;

interface UsageResponse {
  costUsd?: number;
  calls?: number;
  capUsd?: number | null;
}

/**
 * What this meeting has cost so far: Claude, as measured by the server for every call, plus
 * an estimate for Deepgram from the minutes of audio streamed.
 */
export function MeetingCost({
  meetingId,
  audioChannelSeconds,
  refreshKey,
}: {
  meetingId: string;
  audioChannelSeconds: number;
  /** Changes when a new analysis arrives, so the total updates soon after. */
  refreshKey: number;
}) {
  const [usage, setUsage] = useState<UsageResponse | null>(null);
  const lastFetchRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      lastFetchRef.current = Date.now();
      try {
        const res = await fetch(`/api/usage?meetingId=${encodeURIComponent(meetingId)}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as UsageResponse;
        if (!cancelled) setUsage(data);
      } catch {
        /* offline: keep the last total */
      }
    };
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [meetingId]);

  // A new analysis means Claude was just called: refresh, at most every 5 seconds.
  useEffect(() => {
    if (refreshKey === 0 || Date.now() - lastFetchRef.current < 5000) return;
    lastFetchRef.current = Date.now();
    fetch(`/api/usage?meetingId=${encodeURIComponent(meetingId)}`, { cache: "no-store" })
      .then(res => (res.ok ? res.json() : null))
      .then(data => data && setUsage(data))
      .catch(() => {});
  }, [refreshKey, meetingId]);

  const cost = meetingCost(usage?.costUsd ?? 0, audioChannelSeconds, usage?.capUsd ?? null);
  const minutes = Math.round(audioChannelSeconds / 60);
  const nearCap = cost.capUsed !== null && cost.capUsed >= 0.8;
  const title =
    `Claude: ${formatUsd(cost.claudeUsd)} over ${usage?.calls ?? 0} calls (measured). ` +
    `Transcription: about ${formatUsd(cost.transcriptionUsd)} for ${minutes} channel-minute${minutes === 1 ? "" : "s"} of audio (estimated).` +
    (usage?.capUsd ? ` Claude spending cap: ${formatUsd(usage.capUsd)}.` : "");

  return (
    <span data-testid="meeting-cost" title={title} className={nearCap ? "text-amber-400" : "text-neutral-500"}>
      Cost so far: <span className="font-semibold">{formatUsd(cost.totalUsd)}</span>
      <span className="opacity-80">
        {" "}(Claude {formatUsd(cost.claudeUsd)} · speech ~{formatUsd(cost.transcriptionUsd)})
      </span>
      {usage?.capUsd ? <span className="opacity-80"> · cap {formatUsd(usage.capUsd)}</span> : null}
    </span>
  );
}
