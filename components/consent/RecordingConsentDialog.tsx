"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { buildConsentAnnouncement, type ConsentMethod } from "@/lib/privacy/consent";

interface RecordingConsentDialogProps {
  open: boolean;
  meetingId: string;
  userName?: string;
  userCompany?: string;
  onConfirmed: () => void;
  onCancel: () => void;
}

const METHOD_LABELS: Record<ConsentMethod, string> = {
  spoken: "I read it aloud",
  chat: "I posted it in the meeting chat",
  both: "Both",
};

/**
 * Shown before live transcription starts. The user announces the assistant to everyone on the call,
 * confirms they all agreed, and the confirmation is logged server-side with a timestamp.
 */
export function RecordingConsentDialog({ open, meetingId, userName, userCompany, onConfirmed, onCancel }: RecordingConsentDialogProps) {
  const [announcement, setAnnouncement] = useState(() => buildConsentAnnouncement({ userName, userCompany }));
  const [method, setMethod] = useState<ConsentMethod>("spoken");
  const [everyoneAgreed, setEveryoneAgreed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setEveryoneAgreed(false);
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(announcement);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy automatically. Select the text and copy it instead.");
    }
  };

  const confirm = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meetingId, method, announcement }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Could not save the consent record.");
      }
      onConfirmed();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the consent record.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-labelledby="consent-title">
      <div className="w-full max-w-lg rounded-xl border border-neutral-800 bg-neutral-950 p-6 shadow-2xl">
        <h2 id="consent-title" className="text-lg font-bold text-white">Tell everyone before you start</h2>
        <p className="mt-1 text-sm text-neutral-400">
          Many places require every participant to agree before a call is transcribed. Read this out or paste it into the meeting chat, and wait for everyone to agree.
        </p>

        <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-neutral-500" htmlFor="consent-announcement">
          Announcement
        </label>
        <textarea
          id="consent-announcement"
          value={announcement}
          onChange={(e) => setAnnouncement(e.target.value)}
          rows={4}
          className="mt-1 w-full rounded-lg border border-neutral-800 bg-neutral-900 p-3 text-sm text-neutral-200 focus:border-indigo-500 focus:outline-none"
        />
        <button type="button" onClick={copy} className="mt-2 rounded bg-neutral-800 px-3 py-1 text-xs font-semibold text-neutral-200 hover:bg-neutral-700">
          {copied ? "Copied" : "Copy announcement"}
        </button>

        <fieldset className="mt-4">
          <legend className="text-xs font-semibold uppercase tracking-wider text-neutral-500">How did you tell them?</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {(Object.keys(METHOD_LABELS) as ConsentMethod[]).map((m) => (
              <label
                key={m}
                className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs ${method === m ? "border-indigo-500 bg-indigo-950/40 text-indigo-200" : "border-neutral-800 text-neutral-400 hover:bg-neutral-900"}`}
              >
                <input type="radio" name="consent-method" value={m} checked={method === m} onChange={() => setMethod(m)} className="sr-only" />
                {METHOD_LABELS[m]}
              </label>
            ))}
          </div>
        </fieldset>

        <label className="mt-4 flex cursor-pointer items-start gap-2 text-sm text-neutral-200">
          <input type="checkbox" checked={everyoneAgreed} onChange={(e) => setEveryoneAgreed(e.target.checked)} className="mt-0.5 accent-rose-500" />
          <span>Everyone on the call heard this and agreed to be transcribed.</span>
        </label>

        <p className="mt-3 text-xs text-neutral-500">
          Audio is streamed to Deepgram for transcription and is not stored. The transcript is sent to Claude (Anthropic) for live coaching. We log the time you confirmed.{" "}
          <Link href="/privacy" target="_blank" className="text-indigo-400 underline">Privacy notice</Link>
        </p>

        {error && <p className="mt-3 text-sm text-red-400">{error}</p>}

        <div className="mt-5 flex justify-end gap-3">
          <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm text-neutral-400 hover:text-white">
            Cancel
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={!everyoneAgreed || !announcement.trim() || saving}
            className="rounded-lg bg-green-600 px-4 py-2 text-sm font-bold text-white hover:bg-green-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? "Saving..." : "Start transcribing"}
          </button>
        </div>
      </div>
    </div>
  );
}
