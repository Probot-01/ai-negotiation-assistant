"use client";

import React, { useState } from "react";
import { safeNextPath } from "@/lib/security/safeRedirect";

export default function LoginPage() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Sign in failed");
        return;
      }
      // Only follow same-site relative paths.
      window.location.href = safeNextPath(new URLSearchParams(window.location.search).get("next"));
    } catch {
      setError("Sign in failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <form
        onSubmit={handleSubmit}
        style={{
          width: "100%",
          maxWidth: 360,
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius-lg)",
          padding: 28,
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        <h1 style={{ fontSize: 20, fontWeight: 600, color: "var(--text-primary)" }}>NegotiationIQ</h1>
        <p style={{ fontSize: 14, color: "var(--text-secondary)" }}>Enter the access password to continue.</p>
        <input
          type="password"
          autoFocus
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          style={{
            padding: "10px 12px",
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--border)",
            background: "var(--bg)",
            color: "var(--text-primary)",
            fontSize: 14,
          }}
        />
        {error && <p style={{ fontSize: 13, color: "var(--danger)" }}>{error}</p>}
        <button
          type="submit"
          disabled={submitting || !password}
          style={{
            padding: "10px 12px",
            borderRadius: "var(--radius-sm)",
            border: "none",
            background: "var(--accent)",
            color: "white",
            fontWeight: 500,
            cursor: submitting ? "wait" : "pointer",
            opacity: submitting || !password ? 0.6 : 1,
          }}
        >
          {submitting ? "Signing in..." : "Sign in"}
        </button>
      </form>
    </main>
  );
}
