import type { Metadata } from "next";
import Link from "next/link";
import StepCards from "@/components/StepCards";
import PastMeetings from "@/components/PastMeetings";

export const metadata: Metadata = {
  title: "Negotiation Copilot — AI-Powered Deal Intelligence",
  description:
    "An AI negotiation assistant with counterparty research, live coaching and a post-meeting debrief, powered by Claude.",
};

export default function HomePage() {
  return (
    <main className="page-container">
      <header className="mx-auto mb-12 mt-6 max-w-2xl text-center">
        <h1 className="page-title text-[clamp(2rem,5vw,3rem)]">Negotiation Copilot</h1>
        <p className="mx-auto text-lg">
          Prepare with research and a strategy brief, get live coaching during the call, and debrief afterwards.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link href="/setup" className="btn btn-primary">
            Set up a meeting
          </Link>
          <Link href="/demo" className="btn btn-secondary">
            Try a demo meeting
          </Link>
        </div>
      </header>

      <StepCards />

      <PastMeetings />

      <footer className="surface-raised flex flex-wrap items-center justify-between gap-4 text-sm text-neutral-400">
        <span>Powered by Claude, Deepgram and Tavily.</span>
        <Link href="/privacy" className="underline underline-offset-4">
          Privacy and your data
        </Link>
      </footer>
    </main>
  );
}
