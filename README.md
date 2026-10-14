# Negotiation Copilot

An AI assistant for one negotiation at a time. Before the meeting it researches the other side and writes you a strategy brief. During the call it listens, coaches you live and tracks what each side commits to. Afterwards it writes the recap and the follow-up.

Built with Next.js 14 (App Router) and TypeScript. Uses Claude for every AI step, Deepgram for live transcription, Tavily for web research and ChromaDB for search over your documents.

> **Status: prototype.** It runs locally for one user behind a single password. See [Known limitations](#known-limitations).

---

## What it does

New here? **Try the demo meeting** (`/demo`): a sample negotiation with a ready-made brief and transcript, so you can try the prep brief, rehearsal and recap without filling in a setup first.

### 1. Prepare (`/setup`, then the brief on `/meeting`)
- Only two fields are required: who you're negotiating with and what you want. Your walk-away point, priorities, contacts and notes are optional, but they make the brief and the live alerts better.
- Upload background documents (PDF, DOCX or TXT). They are split into chunks and indexed for this meeting only.
- The research agent runs three Tavily web searches on the counterparty, indexes the results, and has Claude extract findings with confidence levels.
- The strategy agent turns your setup and the research into a brief: situation, their likely position and constraints, your leverage, a recommended approach, questions to ask, red flags and a reminder of your walk-away point. Progress streams to the page as each step finishes.
- **Rehearse** (`/rehearsal`): practise against an AI counterparty at three difficulty levels and get feedback before the real call.

### 2. Live meeting (`/meeting`)
- Captures your microphone and the meeting tab's audio in Chrome and transcribes it with Deepgram, labelling speakers. The browser only gets a short-lived Deepgram key from the server.
- Asks you to announce the recording and confirm everyone agreed before transcription starts.
- Every transcript segment is kept. Claude coaching runs on batches of what was said since the last analysis, so it covers the whole conversation without a call per sentence.
- Coaching uses your real plan and research, with the meeting context cached between calls.
- Live panels: a deal sheet of terms as they converge, a walk-away alert when an offer crosses your limit, a commitment log, a talk-time and questions strip, and thumbs up or down on each insight.
- A compact always-on-top overlay for use beside the call, in browsers that support Document Picture-in-Picture.
- An "ask anything" box that answers from your research, your documents and the transcript so far.
- If the page refreshes mid-meeting, the transcript and insights are restored.

### 3. Debrief (`/recap`)
- Claude reads the full transcript and compares what happened against your brief: outcome, what worked, what to improve, action items with owners and dates, and a follow-up email draft. Action items can be exported as calendar events (.ics).
- Log how it went. Logged meetings appear under **Past meetings** on the home page. Sharing an outcome to improve future advice is a separate opt-in.

### Privacy
- `/privacy` explains what is stored, which services see it, and how to delete a meeting's data. Meeting data is deleted automatically after 90 days without activity (configurable).

---

## How it fits together

| Area | Where | Notes |
|---|---|---|
| Claude client | `lib/llm.ts` | One shared client. Sonnet 5.5 for research extraction, strategy and recap. Haiku 5.5 for live coaching, summaries, reranking and Q&A. Structured outputs use JSON schemas. A per-meeting spending cap and usage logging are applied to every call. |
| Research and strategy | `lib/agents/orchestrator.ts`, `researchAgent.ts`, `strategyAgent.ts`, `app/api/research` | Streams progress over server-sent events. |
| Live coaching | `app/api/analyze`, `lib/agents/monitorAgent.ts`, `conversationState.ts`, `liveChecks.ts`, `walkAwayTripwire.ts` | Older conversation is summarised to keep prompts short. Session state is in memory. |
| Search over documents | `lib/rag/*`, `lib/db/vectorStore.ts` | About 300-token chunks with a two-sentence overlap. Local `Xenova/all-MiniLM-L6-v2` embeddings (no embedding API key needed). One ChromaDB collection per meeting. Claude reranks the top results. |
| Entities | `lib/rag/entityExtractor.ts`, `lib/db/knowledgeGraph.ts` | A small JSON knowledge graph per meeting. |
| Audio | `lib/audio/*`, `app/api/deepgram/token` | Mixes mic and tab audio, streams to Deepgram Nova-2. |
| Security | `middleware.ts`, `lib/security/*` | Password login with a signed session cookie, per-IP API rate limit, meeting ID validation on every route that touches disk. |
| Privacy | `lib/privacy/*`, `instrumentation.ts` | Consent log, data deletion, and the retention sweep, which starts with the server. |

Meeting setup, research and strategy live in the browser (`localStorage`) and are sent to the server with each request. Knowledge graphs, outcomes, consent records and feedback are JSON files under `data/` (gitignored).

---

## Getting started

### Prerequisites
- Node.js 18 or newer
- Python 3.8+ to run the ChromaDB server
- Chrome, for capturing the meeting tab's audio

### Environment variables
Copy `.env.example` to `.env.local` and fill it in. Everything is read on the server only.

| Variable | Required | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | Yes | Claude, for every AI step. [console.anthropic.com](https://console.anthropic.com/settings/keys) |
| `TAVILY_API_KEY` | No | Web research; without it the brief has no web sources. [app.tavily.com](https://app.tavily.com) |
| `DEEPGRAM_API_KEY` | Yes | Live transcription. Must be an Admin or Owner key, because the server uses it to mint 10-minute keys for the browser. [console.deepgram.com](https://console.deepgram.com) |
| `DEEPGRAM_PROJECT_ID` | No | Deepgram project for the temporary keys. |
| `APP_ACCESS_PASSWORD` | In production | The login password. If unset, the app is open in local dev and refuses all access in production. |
| `CHROMA_HOST`, `CHROMA_PORT` | No | ChromaDB location. Defaults to `localhost:8000`. |
| `MEETING_RETENTION_DAYS` | No | Delete meeting data after this many days without activity. Default 90; `0` turns it off. |
| `MEETING_COST_CAP_USD` | No | Stop Claude calls for a meeting after it has spent this much. |
| `LOG_LEVEL` | No | `debug`, `info` (default), `warn` or `error`. Logs are one JSON object per line. |
| `RATE_LIMIT_DISABLED` | No | Set to `1` to turn off the per-IP API rate limit, for load tests. |
| `TRUST_PROXY_HOPS` | No | Proxies in front of the app that add to `X-Forwarded-For`. Default `0` ignores the header; use `1` behind one reverse proxy or on Railway. |
| `COOKIE_SECURE` | No | The login cookie is HTTPS-only in production. Set `false` only to try the app over plain HTTP. |

### Install and run

```bash
git clone https://github.com/Probot-01/ai-negotiation-assistant
cd ai-negotiation-assistant
npm install

cp .env.example .env.local   # then fill in your keys

# Terminal 1: ChromaDB
pip install chromadb
chroma run --host localhost --port 8000

# Terminal 2: the app
npm run dev
```

Open http://localhost:3000. If ChromaDB isn't running, document search is skipped and the rest of the flow still works, except deleting a meeting: delete waits until ChromaDB confirms the meeting's search index is gone.

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server |
| `npm run build` / `npm start` | Production build and server |
| `npm test` | Run the Vitest suite in `tests/` |
| `npm run lint` | ESLint (Next.js rules) |
| `npm run test:e2e` | Playwright browser tests in `e2e/`, with Claude, Deepgram, Tavily and ChromaDB faked |
| `npm run eval` | Live-coach evaluation against the real Claude API (costs money; writes `evals/results/`) |

---

## Using it

1. **Set up a meeting.** Enter the counterparty and your goal. Add your walk-away point if you have one, so the live coach can warn you. Upload any documents.
2. **Read the brief** on the left of the meeting page while research and strategy stream in. Rehearse from there if you want a practice run.
3. **Start listening** when the call begins. Announce the recording and confirm consent, allow the microphone, then pick the meeting tab and tick **Share tab audio**.
4. **Watch the coaching**, the deal sheet and the commitment log as you talk. Pop out the overlay if you want it beside the call, and use the ask box for quick questions.
5. **End the meeting** to generate the recap. Copy the follow-up email, export action items, and log how it went.

---

## Known limitations

- **Single user.** One shared password; no accounts or teams.
- **Storage is local.** JSON files under `data/`, ChromaDB, and live session state in memory. Run one server with a persistent disk; serverless and multi-instance hosting don't fit. See `docs/DEPLOY.md`.
- **Only the current meeting lives in the browser.** Starting a new setup replaces the previous one. Past meetings only appear on the home page once you've logged an outcome.
- **Chrome only** for tab audio capture.
- **Speaker labels** come from Deepgram diarization. Choose which speaker is you on the live screen.
- **Reranking uses Claude**, not a dedicated cross-encoder, which costs more at high volume.

---

## License

MIT. See [LICENSE](LICENSE).
