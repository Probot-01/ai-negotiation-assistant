import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Live Meeting | Negotiation Copilot",
  description: "Real-time negotiation assistant — live transcript analysis, tactical suggestions, and counterparty intent detection.",
};

export default function MeetingPage() {
  return (
    <main className="page-container">
      <h1 className="page-title">Live Meeting</h1>
      <p className="page-subtitle">
        Real-time AI assistance during your negotiation. Speak and receive live tactical coaching.
      </p>
      {/* LiveMeetingPanel component will be added here */}
    </main>
  );
}
