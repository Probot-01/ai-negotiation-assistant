// ─── Session ──────────────────────────────────────────────────────────────────

export interface NegotiationSession {
  id: string;
  counterparty: string;
  industry?: string;
  objectives: string[];
  batna?: string;
  constraints: string[];
  status: SessionStatus;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
}

export type SessionStatus = "setup" | "ready" | "live" | "completed";

// ─── Transcript ───────────────────────────────────────────────────────────────

export interface TranscriptEntry {
  id: string;
  sessionId: string;
  speaker: SpeakerRole;
  text: string;
  timestamp: string;
  confidence?: number;
}

export type SpeakerRole = "you" | "counterparty" | "unknown";

// ─── UI State ─────────────────────────────────────────────────────────────────

export interface LivePanelState {
  isListening: boolean;
  currentSuggestion: string | null;
  alertLevel: "none" | "low" | "medium" | "high";
  alertMessage: string | null;
  transcriptEntries: TranscriptEntry[];
}

// ─── Knowledge Graph ──────────────────────────────────────────────────────────

export interface KnowledgeNode {
  id: string;
  type: "entity" | "concept" | "claim" | "tactic";
  label: string;
  properties: Record<string, unknown>;
}

export interface KnowledgeEdge {
  id: string;
  sourceId: string;
  targetId: string;
  relation: string;
  weight?: number;
}

export interface KnowledgeGraph {
  nodes: KnowledgeNode[];
  edges: KnowledgeEdge[];
}
