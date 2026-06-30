import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Setup | Negotiation Copilot",
  description: "Configure your negotiation session — upload documents, set counterparty context, and define your objectives.",
};

export default function SetupPage() {
  return (
    <main className="page-container">
      <h1 className="page-title">Session Setup</h1>
      <p className="page-subtitle">
        Upload supporting documents, set your objectives, and configure the negotiation context before your meeting.
      </p>
      {/* SetupForm component will be added here */}
    </main>
  );
}
