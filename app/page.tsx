import type { Metadata } from "next";
import StepCards from "@/components/StepCards";

export const metadata: Metadata = {
  title: "Negotiation Copilot — AI-Powered Deal Intelligence",
  description:
    "An AI negotiation assistant with real-time coaching, counterparty research, and post-meeting debrief powered by Claude.",
};

export default function HomePage() {
  return (
    <main className="page-container" style={{ paddingTop: "4rem" }}>
      {/* Header */}
      <header style={{ textAlign: "center", marginBottom: "3rem" }}>
        <div
          className="badge badge-accent"
          style={{ margin: "0 auto 1rem", width: "fit-content" }}
        >
          <span className="pulse-dot" />
          AI-Powered · Real-Time · Secure
        </div>
        <h1 className="page-title" style={{ fontSize: "clamp(2rem, 5vw, 3rem)" }}>
          Negotiation Copilot
        </h1>
        <p
          style={{
            color: "var(--text-secondary)",
            fontSize: "1.1rem",
            maxWidth: "540px",
            margin: "0 auto",
          }}
        >
          Research counterparties, get live tactical coaching, and debrief with
          AI — all powered by Claude.
        </p>
      </header>

      {/* Step Cards — Client Component (needs hover event handlers) */}
      <StepCards />

      {/* Status footer */}
      <div
        className="surface-raised"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "1rem",
          fontSize: "0.8rem",
          color: "var(--text-secondary)",
        }}
      >
        <span>Powered by Claude · ChromaDB · Deepgram</span>
        <div style={{ display: "flex", gap: "1rem" }}>
          <span className="badge badge-success">RAG Ready</span>
          <span className="badge badge-accent">Streaming</span>
        </div>
      </div>
    </main>
  );
}
