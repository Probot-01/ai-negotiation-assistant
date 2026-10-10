"use client";

import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { LiveInsight } from "@/types/insight";
import type { DealTerm, WalkAwayStatus } from "@/types/agents";
import { WalkAwayAlert } from "./WalkAwayAlert";
import { computeTalkStats } from "@/lib/agents/talkStats";

interface DocumentPiP {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
}

const getPiP = (): DocumentPiP | null =>
  typeof window !== "undefined" && "documentPictureInPicture" in window
    ? (window as unknown as { documentPictureInPicture: DocumentPiP }).documentPictureInPicture
    : null;

/** Copies the page's CSS (Tailwind included) into the pop-out window so it renders the same. */
function copyStyles(target: Document) {
  Array.from(document.styleSheets).forEach(sheet => {
    try {
      const style = target.createElement("style");
      style.textContent = Array.from(sheet.cssRules).map(r => r.cssText).join("\n");
      target.head.appendChild(style);
    } catch {
      if (sheet.href) {
        const link = target.createElement("link");
        link.rel = "stylesheet";
        link.href = sheet.href;
        target.head.appendChild(link);
      }
    }
  });
}

const TYPE_ICON: Record<string, string> = {
  opportunity: "↗",
  warning: "⚠",
  question: "?",
  flag: "⚑",
  commitment: "✓",
};

interface CoachOverlayProps {
  insights: (LiveInsight & { faded?: boolean })[];
  dealSheet: DealTerm[];
  walkAway: WalkAwayStatus | null;
  walkAwayCondition: string;
  lines: { speaker: "us" | "them"; text: string }[];
}

/**
 * "Pop out coach": a small always-on-top window (Document Picture-in-Picture, Chrome and Edge)
 * that stays visible over a full-screen Zoom or Meet call, with only what matters mid-sentence.
 */
export function CoachOverlay(props: CoachOverlayProps) {
  const [supported, setSupported] = useState(false);
  const [pipWindow, setPipWindow] = useState<Window | null>(null);

  useEffect(() => setSupported(getPiP() !== null), []);
  useEffect(() => () => pipWindow?.close(), [pipWindow]);

  const open = useCallback(async () => {
    const pip = getPiP();
    if (!pip) return;
    if (pipWindow) {
      pipWindow.focus();
      return;
    }
    try {
      const win = await pip.requestWindow({ width: 340, height: 440 });
      copyStyles(win.document);
      win.document.title = "NegotiationIQ coach";
      win.document.body.className = "bg-neutral-950 text-neutral-100 m-0";
      win.addEventListener("pagehide", () => setPipWindow(null));
      setPipWindow(win);
    } catch (err) {
      console.warn("[CoachOverlay] Could not open:", err);
    }
  }, [pipWindow]);

  return (
    <>
      <button
        type="button"
        onClick={open}
        disabled={!supported}
        title={supported ? "Open a small coach window that stays on top of your call" : "Needs a recent Chrome or Edge"}
        className="px-3 py-1 rounded text-xs font-bold uppercase bg-neutral-800 text-neutral-300 hover:bg-neutral-700 disabled:opacity-40 disabled:cursor-not-allowed"
      >
        {pipWindow ? "Coach popped out" : "Pop out coach"}
      </button>
      {pipWindow && createPortal(<OverlayContent {...props} />, pipWindow.document.body)}
    </>
  );
}

export function OverlayContent({ insights, dealSheet, walkAway, walkAwayCondition, lines }: CoachOverlayProps) {
  const tips = insights.filter(i => !i.faded && i.type !== "commitment").slice(0, 3);
  const latestTerm = [...dealSheet].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const talk = computeTalkStats(lines);

  return (
    <div className="flex flex-col gap-2 p-3 text-sm">
      <WalkAwayAlert status={walkAway} condition={walkAwayCondition} />
      {tips.length === 0 ? (
        <p className="text-neutral-500 italic text-xs">No tips right now.</p>
      ) : (
        <ul className="space-y-1.5">
          {tips.map(t => (
            <li
              key={t.id}
              className={`flex gap-2 rounded-md px-2 py-1.5 ${t.tier === "interrupt" ? "bg-amber-950/50 text-amber-50" : "bg-neutral-900 text-neutral-200"}`}
            >
              <span aria-hidden="true" className="w-4 shrink-0 text-center opacity-70">{TYPE_ICON[t.type] ?? "•"}</span>
              <span className="leading-snug">{t.text}</span>
            </li>
          ))}
        </ul>
      )}
      {latestTerm && (
        <p className="rounded-md border border-sky-900/40 px-2 py-1.5 text-xs text-sky-200">
          <span className="font-semibold">{latestTerm.term}:</span> us {latestTerm.ourPosition || "?"} · them {latestTerm.theirPosition || "?"}
        </p>
      )}
      {talk.total > 0 && (
        <p className={`text-xs ${talk.dominating ? "text-amber-300" : "text-neutral-500"}`}>
          You&apos;re talking {Math.round(talk.usShare * 100)}% of the time
          {talk.dominating ? ". Ask a question and listen." : "."}
        </p>
      )}
    </div>
  );
}
