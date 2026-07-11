# NegotiationIQ

> AI-powered negotiation intelligence platform. Research counterparties, receive real-time strategic guidance during live meetings, and extract structured intelligence from every negotiation.

![Next.js](https://img.shields.io/badge/Next.js-14-black?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?logo=typescript)
![Groq](https://img.shields.io/badge/Groq-LLaMA_3.3_70B-orange)
![ChromaDB](https://img.shields.io/badge/ChromaDB-Vector_Store-purple)
![Deepgram](https://img.shields.io/badge/Deepgram-Nova--2-green)
![License](https://img.shields.io/badge/License-MIT-lightgrey)

---

## Overview

Negotiation outcomes are heavily determined by **information asymmetry** — the side that knows more about the other's constraints, priorities, and alternatives holds a structural advantage. NegotiationIQ closes that gap by running a multi-agent AI pipeline before and during every negotiation.

The system operates across **three distinct phases**: pre-meeting counterparty research (autonomous ReAct agent loop across live web data), live meeting copilot (real-time transcript analysis with tiered insight delivery), and post-meeting debrief (structured recap with BATNA comparison, action items, and follow-up email draft). It is designed for enterprise sales teams, procurement leaders, legal negotiators, and founders who negotiate high-stakes deals repeatedly.

What makes it technically interesting is the combination of **Retrieval-Augmented Generation** for grounded, hallucination-resistant responses, a **multi-agent orchestration** layer where each specialist agent has a narrow scope, and a **real-time audio pipeline** using dual-stream capture and speaker diarization — all streaming live over SSE from a Next.js 14 App Router backend.

---

## Architecture

### System Layers

| Layer | Purpose | Key Technologies |
|-------|---------|-----------------|
| **Ingestion** | Collect counterparty intelligence from live web data | Tavily Search API, PDF/DOCX text extraction |
| **Knowledge** | Store and retrieve research for grounded responses | ChromaDB, OpenAI `text-embedding-3-small`, JSON knowledge graph |
| **Agent Orchestration** | Coordinate specialist agents across research → strategy → live monitoring | Multi-agent ReAct loop, SSE streaming |
| **Inference** | Structured LLM output with schema enforcement | Groq LLaMA 3.3 70B, Zod validation, JSON mode |
| **Real-time Audio** | Capture both sides of audio, transcribe with speaker labels | Deepgram Nova-2, Web Audio API, `getDisplayMedia` |
| **UX** | Streaming interface with progressive state updates | Next.js 14 App Router, React context, SSE |
| **Learning Loop** | Collect post-meeting outcome labels for future fine-tuning | Outcome API, JSON storage, fine-tune pipeline scaffold |

---

### Agent Architecture

**Orchestrator** — The top-level controller. Accepts the meeting setup payload, sequences the Research and Strategy agents, exposes progress events via SSE, and handles graceful degradation if a downstream agent fails. It is intentionally thin — its only job is sequencing and error routing.

**Research Agent** — Runs three targeted Tavily web searches against the counterparty, ingests the results into the per-meeting ChromaDB collection, then passes the raw sources through Groq to extract structured findings (`claim`, `confidence`). By separating research from strategy, the system can swap the web source (e.g., from Tavily to a CRM integration) without touching the strategy layer.

**Strategy Agent** — Consumes the research summary and meeting setup to produce a structured `StrategyBrief`: situation analysis, their likely position, their constraints, our leverage points, recommended approach, five tactical questions, red flags, and a BATNA reminder. Uses Groq in JSON mode with a strict Zod schema — no free-text output that could silently malform.

**Live Monitor Agent** — Processes incoming transcript segments during the live meeting. Produces two tiers of insights: `interrupt` (commitments, contradictions, price anchors — things that need immediate attention) and `pause` (patterns, strategic observations, questions to raise at the next natural break). Each insight includes a rationale and urgency score. Calls are debounced at 20-second intervals to respect API rate limits while keeping latency low.

**Recap Agent** — At meeting end, receives the full transcript, pre-meeting strategy, and extracted commitments. Compares actual outcome against the original strategic brief to surface what worked and what to do differently. Produces a structured `MeetingRecap` including action items with owners and deadlines, key moments, and a ready-to-send follow-up email draft.

---

### RAG Pipeline

1. **Ingestion** — Tavily search results and uploaded documents are chunked using a sliding window (chunk size: 512 tokens, 64-token overlap) to preserve semantic continuity across boundaries.
2. **Embedding** — Each chunk is embedded via OpenAI `text-embedding-3-small` (1536 dimensions). Hash-based embeddings are used as a local fallback when the OpenAI key is unavailable.
3. **Storage** — Embeddings are stored in per-meeting isolated ChromaDB collections. Isolation ensures that research from one meeting never bleeds into another counterparty's context.
4. **Retrieval** — At query time (live meeting chatbox, strategy generation), the top-K most similar chunks are retrieved via cosine similarity.
5. **Reranking** — Retrieved chunks are passed through a cross-encoder reranker (LLM-as-reranker) to re-score by relevance to the specific query, removing noise before context injection.
6. **Context injection** — The reranked chunks are injected into agent prompts with source attribution, enabling responses grounded in actual research rather than LLM parametric memory.

---

## Features

### Pre-Meeting Intelligence
- Autonomous counterparty research via multi-step Tavily web search
- Extracts: recent news, financial position, leadership signals, competitive pressures, strategic priorities
- Generates a structured strategy brief with BATNA analysis, likely positions, leverage points, and five suggested tactical questions
- All claims are sourced — strategy references specific research findings, not hallucinations

### Live Meeting Copilot
- Captures both sides of audio: microphone (your voice) and system audio via `getDisplayMedia` (their voice through the meeting software)
- Real-time transcription with speaker diarization via Deepgram Nova-2 WebSocket
- Two-tier insight system:
  - **Interrupt tier**: Commitment detected, contradiction flagged, price anchor identified — surfaces immediately
  - **Pause tier**: Conversation pattern, strategic observation, suggested follow-up — surfaces between natural breaks
- Live commitment log tracking what each side has agreed to
- In-meeting query box with RAG access to pre-meeting research and live transcript context

### Post-Meeting Recap
- Extracts all commitments, action items with owners and deadlines, and key moments
- Explicitly compares actual outcome against the pre-meeting strategic brief
- Generates a follow-up email draft ready to send
- Outcome tracking form for labelling whether the goal was achieved (feeds the fine-tuning pipeline)

---

## Tech Stack

| Category | Technology | Rationale |
|----------|-----------|-----------|
| Framework | Next.js 14 (App Router) | Full-stack TypeScript, streaming SSE support, zero-config deployment |
| Language | TypeScript | End-to-end type safety across agent interfaces, API contracts, and Zod schemas |
| Primary LLM | Groq — LLaMA 3.3 70B | Fast inference for prototype; all agent code is pre-wired for Claude migration |
| Embeddings | OpenAI `text-embedding-3-small` | Best-in-class retrieval quality at low cost |
| Vector Store | ChromaDB | Local, free, and API-compatible with production vector DBs |
| Transcription | Deepgram Nova-2 | Speaker diarization, low-latency WebSocket streaming, word-level confidence |
| Web Search | Tavily | Structured web search purpose-built for LLM agents |
| Schema Validation | Zod | Enforced on all LLM outputs — prevents malformed agent responses from crashing |
| Audio Capture | Web Audio API + `getDisplayMedia` | No software install required — runs entirely in Chrome |

---

## AI Concepts Implemented

- [x] Retrieval Augmented Generation (RAG)
- [x] Multi-agent orchestration with specialized agents
- [x] Agentic ReAct loop (Reason → Act → Observe)
- [x] Semantic chunking with sliding window overlap
- [x] Cross-encoder reranking for retrieval precision
- [x] Streaming LLM inference with structured schema enforcement (Zod + JSON mode)
- [x] Named entity extraction and lightweight knowledge graph
- [x] Real-time sentiment and hedge language detection
- [x] Rolling transcript summarization for long meetings
- [x] Speaker diarization with dual audio capture (mic + system audio)
- [x] Outcome collection pipeline (fine-tuning scaffold)
- [ ] Prompt caching — implemented, pending Anthropic migration
- [ ] Fine-tuning on negotiation outcomes — pipeline ready, awaiting sufficient outcome data (200+ meetings)

---

## Project Structure

```
negotiation-copilot/
├── app/
│   ├── api/
│   │   ├── research/        # Orchestrator entry point, SSE streaming pipeline
│   │   ├── analyze/         # Live monitor agent — called per transcript segment
│   │   ├── recap/           # Post-meeting debrief generation
│   │   ├── ingest/          # Document ingestion endpoint (PDF, DOCX, text)
│   │   ├── query/           # RAG query endpoint for in-meeting chatbox
│   │   ├── outcome/         # Post-meeting outcome label collection
│   │   ├── strategy/        # Standalone strategy regeneration endpoint
│   │   ├── deepgram/        # Deepgram token endpoint for client-side WebSocket
│   │   ├── extract-text/    # PDF/DOCX text extraction endpoint
│   │   └── delete/          # Meeting data cleanup endpoint
│   ├── setup/               # Meeting setup form (counterparty details, goals, BATNA)
│   ├── meeting/             # Live meeting page — strategy brief + copilot panel
│   └── recap/               # Post-meeting recap and outcome submission
├── lib/
│   ├── agents/              # All agent classes (Orchestrator, Research, Strategy, Monitor, Recap)
│   ├── rag/                 # Chunking, embedding, retrieval, reranking pipeline
│   ├── db/                  # ChromaDB client and JSON knowledge graph
│   ├── audio/               # Dual audio capture and Deepgram WebSocket client
│   ├── prompts/             # All system prompts as exported TypeScript constants
│   └── context/             # React MeetingContext — shared state across pages
├── components/              # Shared UI components
├── types/                   # TypeScript interfaces and Zod schemas
└── data/                    # Local graph and outcome storage (gitignored)
    ├── graphs/              # Per-entity knowledge graph JSON files
    └── outcomes/            # Meeting outcome label records
```

---

## Getting Started

### Prerequisites

- **Node.js 18+**
- **Python 3.8+** (for ChromaDB server)
- **Chrome** browser (required for `getDisplayMedia` system audio capture)

### API Keys Required

| Variable | Service | Purpose | Get it at |
|----------|---------|---------|-----------|
| `GROQ_API_KEY` | Groq | LLM inference (research, strategy, monitor, recap) | [console.groq.com](https://console.groq.com) |
| `OPENAI_API_KEY` | OpenAI | Embeddings only (`text-embedding-3-small`) | [platform.openai.com](https://platform.openai.com) |
| `TAVILY_API_KEY` | Tavily | Web search for research agent | [app.tavily.com](https://app.tavily.com) |
| `DEEPGRAM_API_KEY` | Deepgram | Server-side transcription config | [console.deepgram.com](https://console.deepgram.com) |
| `NEXT_PUBLIC_DEEPGRAM_API_KEY` | Deepgram | Client-side WebSocket connection | Same key as above |
| `CHROMA_HOST` | ChromaDB | Vector store host (default: `localhost`) | — |
| `CHROMA_PORT` | ChromaDB | Vector store port (default: `8000`) | — |

### Installation

```bash
# 1. Clone the repository
git clone https://github.com/yourusername/negotiation-copilot
cd negotiation-copilot

# 2. Install dependencies
npm install

# 3. Configure environment variables
cp .env.local.example .env.local
# Open .env.local and fill in your API keys

# 4. Start ChromaDB (keep this terminal open)
pip install chromadb
chroma run --host localhost --port 8000

# 5. Start the application (new terminal)
npm run dev
```

Open **http://localhost:3000**

> **Note:** ChromaDB must be running before starting the app. If ChromaDB is unavailable, research ingestion and RAG retrieval will be silently skipped — the core meeting flow will still work.

### How to Use

1. **Go to `/setup`** — Fill in your name, company, the counterparty's details, meeting topic, your goal, and your walk-away condition (BATNA).
2. **Optionally upload documents** — Contracts, previous meeting notes, pricing sheets. These are chunked and embedded into the meeting's RAG collection.
3. **Click "Research & Generate Brief"** — Wait ~60 seconds while the agent searches the web, extracts findings, and generates your strategy brief.
4. **Review the Strategy Brief** on the left panel of the meeting page — read the situation analysis, their likely position, leverage points, and tactical questions before the meeting starts.
5. **When the meeting begins, click "Start Listening":**
   - Grant microphone permission when prompted
   - A screen-share dialog will open — select the tab or window containing the meeting (Zoom, Teams, Meet, etc.) and **check "Share tab audio"**
6. **Watch real-time insights appear** in the right panel as the conversation develops — commitments are flagged, contradictions are surfaced, suggested questions appear.
7. **Use the query box** at any time to ask questions — e.g. *"What did their last earnings call say about budget?"* — the system queries both your pre-meeting research and the live transcript.
8. **Click "End Meeting & Generate Recap"** when the meeting concludes. The system stops recording and navigates to the recap page.
9. **Review the recap** — copy the follow-up email draft, review action items with owners, and submit the outcome form so the meeting label is saved.

---

## Roadmap

### Near-term — Anthropic Claude Migration
All agent code contains `// [ANTHROPIC - RESTORE LATER]` comment blocks with the original Claude implementation. The migration is a search-and-uncomment operation.

- [ ] Restore Anthropic Claude Sonnet (search `ANTHROPIC - RESTORE LATER` to see all switch points)
- [ ] Enable prompt caching — `cache_control` breakpoints are pre-positioned for 60–80% cost reduction on live analysis calls
- [ ] Restore `tool_use` structured output for stronger schema guarantees than JSON mode

### V2 — Production Architecture
- [ ] Neo4j for knowledge graph (replace JSON file store)
- [ ] Cohere Rerank API (replace LLM-as-reranker)
- [ ] Redis for `ConversationState` (enables multi-instance horizontal scaling)
- [ ] Zoom and Google Meet webhook integration (eliminate manual audio routing)
- [ ] Salesforce / HubSpot CRM integration (auto-populate setup from deal data)
- [ ] User authentication and multi-tenant support

### V3 — Intelligence Layer
- [ ] Fine-tune on negotiation outcomes (pipeline ready, needs 200+ labelled outcomes)
- [ ] Industry-specific negotiation models (SaaS contracts, procurement, M&A)
- [ ] Longitudinal relationship intelligence (track counterparty across all meetings over time)
- [ ] Outcome prediction model ("based on their signals so far, likelihood of closing is ~X%")

---

## Known Limitations (Prototype)

This is an honest assessment — the architecture decisions are made with production migration in mind:

- **LLM Provider**: Using Groq (free tier) instead of Anthropic Claude. Strategy generation occasionally hits the 12k TPM rate limit on complex research sessions. All Claude code is preserved in comments — see `// [ANTHROPIC - RESTORE LATER]`.
- **Embeddings**: Falls back to hash-based local embeddings if `OPENAI_API_KEY` is unavailable. Functional for development but degrades retrieval quality vs. real semantic embeddings.
- **Knowledge Graph**: JSON file-based, not a real graph database. Queryable for the prototype, but should migrate to Neo4j for production to enable proper relationship traversal.
- **ConversationState**: In-memory per-request. State is lost on server restart. Redis needed for multi-instance production deployments.
- **Audio**: Requires Chrome. Firefox and Safari do not support `getDisplayMedia` with system audio. No fallback for those browsers.
- **Speaker Diarization**: Deepgram returns generic `Speaker 0` / `Speaker 1` labels. The user must manually assign which speaker is "Me" vs. "Counterparty" via the in-meeting toggle.

---

## Why This Architecture

The multi-agent approach is deliberate: a single large prompt that attempts research, strategy, and live monitoring simultaneously would hit context limits, be impossible to debug, and would fail completely if any one capability failed. Separating agents means each can be developed, tested, and swapped independently — the Research Agent already has a Tavily implementation and a fallback path, and the Strategy Agent can be swapped between Groq and Claude with three lines of code.

RAG is used instead of stuffing context because counterparty research grows across multiple meetings. A company you've negotiated with three times has accumulated research, past meeting recaps, and outcome data — that cannot fit in a context window, but it can be retrieved relevantly at query time. The per-meeting ChromaDB collection isolation means that retrieval is always scoped: asking "what did they say about budget?" during one meeting will only retrieve context from that meeting and prior meetings with that same counterparty.

The outcome collection pipeline exists now — before there are enough data points to actually use it — because the cost of not collecting structured labels during a demo is permanent data loss. Fine-tuning on 200+ real negotiation outcomes (strategy recommended → outcome achieved / not achieved) would produce a model that genuinely understands negotiation dynamics, not just one that was trained on general internet text.

---

## License

MIT — see [LICENSE](LICENSE) for details.
