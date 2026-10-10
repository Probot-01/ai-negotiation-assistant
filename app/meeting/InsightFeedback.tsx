"use client";

import React from "react";
import type { LiveInsight } from "@/types/insight";

export type Vote = "up" | "down";

/** Saves a vote (or clears it with null). Failures are logged, never shown: feedback is optional. */
export async function sendInsightFeedback(meetingId: string, insight: LiveInsight, vote: Vote | null) {
  try {
    await fetch("/api/insight-feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ meetingId, insightId: insight.id, text: insight.text, type: insight.type, vote }),
    });
  } catch (err) {
    console.warn("[InsightFeedback] Not saved:", err);
  }
}

/** Thumbs up / down on one coaching tip. Clicking the active thumb again clears it. */
export function InsightFeedback({ vote, onVote }: { vote: Vote | undefined; onVote: (vote: Vote | null) => void }) {
  const button = (v: Vote, label: string, icon: string) => (
    <button
      type="button"
      aria-label={label}
      aria-pressed={vote === v}
      title={label}
      onClick={() => onVote(vote === v ? null : v)}
      className={`rounded px-1 text-xs transition-opacity ${vote === v ? "opacity-100" : "opacity-40 hover:opacity-100 focus-visible:opacity-100"}`}
    >
      {icon}
    </button>
  );
  return (
    <span className="inline-flex gap-0.5">
      {button("up", "Helpful", "👍")}
      {button("down", "Not helpful", "👎")}
    </span>
  );
}
