"use client";

import Link from "next/link";
import { useMeeting } from "@/lib/context/MeetingContext";

interface Step {
  step: string;
  title: string;
  description: string;
  icon: string;
  /** Where the card goes, or null when the step isn't available yet. */
  href: string | null;
  cta: string;
  /** Shown instead of the CTA when the step isn't available. */
  blockedReason?: string;
}

export default function StepCards() {
  const { meetingId, setup, fullTranscript } = useMeeting();
  const hasMeeting = Boolean(meetingId && setup);
  const counterparty = setup?.counterpartyCompany?.trim();

  const steps: Step[] = [
    {
      step: "01",
      title: "Prepare",
      description: "Set your goal and walk-away point, add background documents, and get a research and strategy brief.",
      icon: "⚙",
      href: "/setup",
      cta: hasMeeting ? "Start a new meeting" : "Set up a meeting",
    },
    {
      step: "02",
      title: "Live meeting",
      description: "Live transcript with coaching, commitment tracking and walk-away alerts while you negotiate.",
      icon: "🎙",
      href: hasMeeting ? "/meeting" : null,
      cta: counterparty ? `Continue meeting with ${counterparty}` : "Continue your meeting",
      blockedReason: "Set up a meeting first.",
    },
    {
      step: "03",
      title: "Debrief",
      description: "A recap of what was agreed, which tactics were used, and follow-up actions.",
      icon: "📊",
      href: hasMeeting && fullTranscript ? "/recap" : null,
      cta: "Open the recap",
      blockedReason: hasMeeting ? "Available after you end the meeting." : "Available after your first meeting.",
    },
  ];

  return (
    <ol className="mb-12 grid list-none grid-cols-1 gap-6 md:grid-cols-3" aria-label="How it works">
      {steps.map((s) => {
        const body = (
          <>
            <div className="mb-3 text-xs font-bold uppercase tracking-[0.12em] text-indigo-400">Step {s.step}</div>
            <div className="mb-2 text-3xl" aria-hidden="true">{s.icon}</div>
            <h2 className="mb-2 text-lg">{s.title}</h2>
            <p className="mb-4 text-sm leading-relaxed">{s.description}</p>
            {s.href ? (
              <span className="text-sm font-semibold text-indigo-300">{s.cta} →</span>
            ) : (
              <span className="text-sm text-neutral-400">{s.blockedReason}</span>
            )}
          </>
        );
        return (
          <li key={s.step}>
            {s.href ? (
              <Link
                href={s.href}
                className="surface block h-full transition hover:-translate-y-1 hover:border-indigo-500 focus-visible:-translate-y-1 focus-visible:border-indigo-500"
              >
                {body}
              </Link>
            ) : (
              <div className="surface h-full opacity-75" aria-disabled="true">
                {body}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
