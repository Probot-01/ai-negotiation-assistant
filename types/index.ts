/**
 * types/index.ts
 *
 * Central barrel export for all TypeScript types and Zod schemas.
 *
 * Import order matters for readability:
 * 1. Primitive/foundation types (no dependencies)
 * 2. Domain types (depend on foundation)
 * 3. LLM output types (depend on domain types)
 * 4. Legacy pipeline types (from initial scaffold)
 */

// ── Foundation ────────────────────────────────────────────────────────────────
export * from "./entity";        // ExtractedEntity — no deps
export * from "./commitment";    // Commitment — no deps

// ── Session ───────────────────────────────────────────────────────────────────
export * from "./meeting";       // MeetingSetup
export * from "./chunk";         // DocumentChunk (rich domain version)

// ── LLM Output Types + Zod Schemas ───────────────────────────────────────────
export * from "./research";      // ResearchSource, ResearchFinding, ResearchSummary + schemas
export * from "./strategy";      // StrategyBrief + schema
export * from "./insight";       // LiveInsight + schema
export * from "./recap";         // MeetingRecap, ActionItem + schema

// ── Legacy pipeline types (RAG internals) ────────────────────────────────────
// These are kept for backward compat with lib/rag/* and lib/db/*
export * from "./agents";        // Agent request/response types
export * from "./rag";           // RAG pipeline internals (EmbeddingVector etc.)
export * from "./session";       // NegotiationSession, TranscriptEntry
