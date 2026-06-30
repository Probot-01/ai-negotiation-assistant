import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Meeting Recap | Negotiation Copilot",
  description: "Post-meeting debrief — review outcomes, key moments, counterparty tactics, and AI-generated follow-up recommendations.",
};

export default function RecapPage() {
  return (
    <main className="page-container">
      <h1 className="page-title">Meeting Recap</h1>
      <p className="page-subtitle">
        Post-negotiation debrief. Review what happened, what worked, and what to do next.
      </p>
      {/* RecapReport component will be added here */}
    </main>
  );
}
