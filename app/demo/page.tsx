"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useMeeting } from "@/lib/context/MeetingContext";
import {
  DEMO_RESEARCH,
  DEMO_SETUP,
  DEMO_STRATEGY,
  DEMO_TRANSCRIPT,
  isDemoMeeting,
  newDemoMeetingId,
} from "@/lib/demo/sampleMeeting";
import type { Commitment } from "@/types/commitment";

const STEPS = [
  {
    href: "/meeting",
    title: "1. Prep brief",
    body: "The research and negotiation plan, ready before the call. No research is run, so it opens instantly.",
  },
  {
    href: "/rehearsal",
    title: "2. Rehearse",
    body: "Practise against an AI playing Trackwise's VP of Sales, then get scored on how you did.",
  },
  {
    href: "/recap",
    title: "3. Debrief",
    body: "Turn a recorded call into a recap, action items and a follow-up email. Uses a sample transcript.",
  },
];

function demoCommitments(): Commitment[] {
  const now = new Date().toISOString();
  return [
    {
      id: crypto.randomUUID(),
      speaker: "them",
      text: "Send a revised proposal at $98,000 a year with 24/7 support and the uptime clause by tomorrow afternoon.",
      timestamp: now,
      confirmed: true,
      quoteVerified: true,
    },
    {
      id: crypto.randomUUID(),
      speaker: "us",
      text: "Confirm with finance and reply by Thursday.",
      timestamp: now,
      confirmed: true,
      quoteVerified: true,
    },
  ];
}

export default function DemoPage() {
  const { meetingId, setMeetingData, setAnalysisData, setRecapData } = useMeeting();
  const [loaded, setLoaded] = useState(isDemoMeeting(meetingId));

  const loadDemo = () => {
    if (meetingId && !isDemoMeeting(meetingId)) {
      const ok = window.confirm(
        "This replaces the meeting you have open in this browser with the demo meeting. Continue?"
      );
      if (!ok) return;
    }
    setMeetingData(newDemoMeetingId(), DEMO_SETUP);
    setAnalysisData(DEMO_RESEARCH, DEMO_STRATEGY);
    setRecapData(DEMO_TRANSCRIPT, demoCommitments());
    setLoaded(true);
  };

  return (
    <main className="min-h-screen bg-neutral-950 text-neutral-200 px-4 py-12">
      <div className="max-w-3xl mx-auto">
        <Link href="/" className="text-xs text-neutral-500 hover:text-neutral-300">
          ← Home
        </Link>
        <h1 className="text-3xl font-bold text-white mt-4">Try a demo meeting</h1>
        <p className="text-neutral-400 mt-2 leading-relaxed">
          Alex from Brightline Logistics is renewing a fleet-tracking contract with Trackwise. The vendor
          opened at $118,000 a year; Alex wants $96,000 with 24/7 support and will walk away above $110,000.
          Everything in this demo is made up.
        </p>

        {!loaded ? (
          <button
            onClick={loadDemo}
            className="mt-8 px-5 py-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
          >
            Load the demo meeting
          </button>
        ) : (
          <>
            <p className="mt-8 text-sm text-emerald-400">Demo meeting loaded. Pick where to start:</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {STEPS.map((step) => (
                <Link
                  key={step.href}
                  href={step.href}
                  className="block p-4 rounded-xl border border-neutral-800 bg-neutral-900/60 hover:border-indigo-500/60 transition-colors"
                >
                  <div className="font-semibold text-white">{step.title}</div>
                  <p className="text-sm text-neutral-400 mt-1">{step.body}</p>
                </Link>
              ))}
            </div>
            <button onClick={loadDemo} className="mt-6 text-xs text-neutral-500 hover:text-neutral-300 underline">
              Reset the demo
            </button>
          </>
        )}

        <p className="mt-10 text-xs text-neutral-500">
          The prep brief and transcript are pre-written. Rehearsal and the debrief call Claude, so they need
          ANTHROPIC_API_KEY set on the server.
        </p>
      </div>
    </main>
  );
}
