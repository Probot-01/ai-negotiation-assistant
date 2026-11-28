import type { Metadata } from "next";
import { CurrentMeetingDataPanel } from "@/components/privacy/CurrentMeetingDataPanel";
import { getRetentionDays } from "@/lib/privacy/retention";

// Read the retention setting at request time, not at build time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Privacy",
  description: "What Negotiation Copilot stores, which services see your data, and how to delete it.",
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-lg font-bold text-white">{title}</h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed text-neutral-300">{children}</div>
    </section>
  );
}

export default function PrivacyPage() {
  const retentionDays = getRetentionDays();
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 text-neutral-200">
      <h1 className="text-3xl font-bold text-white">Privacy notice</h1>
      <p className="mt-3 text-neutral-400">
        Negotiation Copilot handles sensitive material: prices, walk-away points and private conversations. This page says what it
        collects, where that data goes, and how to delete it.
      </p>

      <Section title="Recording consent">
        <p>
          Before live transcription starts, the app asks you to announce it to everyone on the call, by reading out or pasting a
          short message, and to confirm that everyone agreed. Many places, including several US states and most of the EU, require
          every participant&apos;s consent before a call is recorded or transcribed. You are responsible for getting it.
        </p>
        <p>Each confirmation is logged with the announcement text, how it was given, and the time.</p>
      </Section>

      <Section title="Which services see your data">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>Deepgram</strong> receives meeting audio, streamed straight from your browser, and returns the transcript. The
            app never records or stores audio.
          </li>
          <li>
            <strong>Anthropic (Claude)</strong> receives your meeting setup, research, strategy and the live transcript to produce
            the brief, live coaching and the recap.
          </li>
          <li>
            <strong>Tavily</strong> receives web search queries built from the counterparty company and contact names during
            research.
          </li>
        </ul>
        <p>Embeddings for search are computed on this server and are not sent to a third party.</p>
      </Section>

      <Section title="What is stored, and where">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>On this server:</strong> a search index per meeting (research, uploaded documents, the recap transcript and any
            outcome you save), a knowledge graph of people and companies, the outcome record if you submit one, the consent log,
            your thumbs up or down on coaching tips, its recap and the follow-ups from it, its deep reads (negotiation intelligence, which later meetings with the same company draw on), and the meeting&apos;s AI token and cost totals.
            The live session is held in memory and dropped after three idle hours.
          </li>
          <li>
            <strong>In this browser:</strong> the current meeting&apos;s setup, research, strategy, transcript, commitments and live
            coaching screen (tips, deal sheet, concessions), so a
            refresh doesn&apos;t lose them. They stay until you start a new meeting or clear them below.
          </li>
        </ul>
        <p>Research about a named contact is deleted along with the meeting.</p>
      </Section>

      <Section title="How long data is kept">
        {retentionDays === null ? (
          <p>
            Automatic deletion is turned off on this server, so stored meeting data stays until you delete it. Set
            MEETING_RETENTION_DAYS to turn it on.
          </p>
        ) : (
          <p>
            A meeting is deleted from this server automatically once it has had no activity for {retentionDays} days. That covers
            its search index, knowledge graph, outcome record, consent log, tip feedback, saved recap, follow-ups, deep reads and cost totals. The check runs every six hours.
          </p>
        )}
        <p>Data kept in your browser is not affected by this limit; clear it below or by starting a new meeting.</p>
      </Section>

      <Section title="Outcomes and product improvement">
        <p>
          Saving a meeting outcome is optional. A saved outcome is kept with its meeting and is also shown in later meetings with the
          same company, so you can see how earlier negotiations went. The opt-in box only decides whether it is also used to improve
          future recommendations.
        </p>
      </Section>

      <Section title="Delete your data">
        <p>
          Deleting a meeting permanently removes its search index, knowledge graph, outcome record, consent log, tip feedback, saved recap, follow-ups,
          deep reads, cost totals and live session from the server, then clears it from this browser. If the search database can&apos;t be reached, nothing is
          deleted and you&apos;re told to try again, so a meeting is never only partly removed. You can also do this from the recap
          page after a meeting.
        </p>
        <div className="mt-4 rounded-xl border border-red-900/30 bg-red-950/10 p-5">
          <CurrentMeetingDataPanel />
        </div>
      </Section>
    </main>
  );
}
