"use client";

import Link from "next/link";

const steps = [
  {
    href: "/setup",
    step: "01",
    title: "Setup Session",
    description:
      "Upload documents, define objectives, set your BATNA, and generate your negotiation strategy.",
    icon: "⚙",
    color: "var(--accent)",
  },
  {
    href: "/meeting",
    step: "02",
    title: "Live Meeting",
    description:
      "Real-time transcript monitoring, tactic detection, and streaming tactical suggestions as you negotiate.",
    icon: "🎙",
    color: "var(--success)",
  },
  {
    href: "/recap",
    step: "03",
    title: "Debrief",
    description:
      "Post-meeting analysis — objectives achieved, counterparty tactics used, and follow-up actions.",
    icon: "📊",
    color: "var(--warning)",
  },
];

export default function StepCards() {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
        gap: "1.5rem",
        marginBottom: "3rem",
      }}
    >
      {steps.map((s) => (
        <Link
          key={s.href}
          href={s.href}
          className="surface"
          style={{
            display: "block",
            textDecoration: "none",
            transition: "transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease",
            cursor: "pointer",
          }}
          onMouseEnter={(e) => {
            const el = e.currentTarget as HTMLElement;
            el.style.transform = "translateY(-4px)";
            el.style.borderColor = s.color;
            el.style.boxShadow = `0 8px 32px ${s.color}22`;
          }}
          onMouseLeave={(e) => {
            const el = e.currentTarget as HTMLElement;
            el.style.transform = "translateY(0)";
            el.style.borderColor = "var(--border)";
            el.style.boxShadow = "none";
          }}
        >
          <div
            style={{
              fontSize: "0.7rem",
              fontWeight: 700,
              color: s.color,
              letterSpacing: "0.12em",
              marginBottom: "0.75rem",
              textTransform: "uppercase",
            }}
          >
            STEP {s.step}
          </div>
          <div style={{ fontSize: "1.75rem", marginBottom: "0.5rem" }}>{s.icon}</div>
          <h2 style={{ fontSize: "1.15rem", marginBottom: "0.5rem" }}>{s.title}</h2>
          <p style={{ fontSize: "0.875rem", lineHeight: 1.6 }}>{s.description}</p>
        </Link>
      ))}
    </div>
  );
}
