# Negotiation Copilot

Negotiation Copilot is a real-time AI assistant for critical negotiations. It ingests background context to build a pre-meeting strategy, actively listens to your call to provide tactical insights in the moment, and generates a structured debrief immediately afterward. By tying tactical advice directly to real-world outcomes, it continuously learns what works.

## Architecture Overview

The system is built on a modular, multi-agent architecture divided into six core layers:

1. **Ingestion Layer:** Extracts text from uploaded PDFs/DOCX and formats user inputs. ([`app/api/ingest`](./app/api/ingest), [`app/api/extract-text`](./app/api/extract-text))
2. **Knowledge & RAG Layer:** Handles semantic chunking, OpenAI embeddings, and interactions with the vector database. ([`lib/rag`](./lib/rag), [`lib/db/vectorStore.ts`](./lib/db/vectorStore.ts))
3. **Agent Orchestration:** Coordinates complex, multi-step pipelines and streams state updates to the client. ([`lib/agents/orchestrator.ts`](./lib/agents/orchestrator.ts))
4. **Inference Layer:** The brain of the application, utilizing independent agents to interface with Anthropic Claude for reasoning. ([`lib/agents`](./lib/agents))
5. **UX Layer:** The React/Next.js frontend that handles audio capture, layout, and real-time state visualization. ([`app/meeting`](./app/meeting), [`app/recap`](./app/recap))
6. **Learning Loop:** A persistence layer designed to capture ground-truth negotiation outcomes for future model fine-tuning. ([`lib/db/outcomeStore.ts`](./lib/db/outcomeStore.ts))

## Tech Stack

- **Next.js (App Router):** Provides a unified, full-stack React framework combining backend API routes with a responsive frontend.
- **Tailwind CSS:** Allows for fast, utility-first styling to build a custom, premium aesthetic without rigid component libraries.
- **OpenAI API (`text-embedding-3-small`):** Fast, cheap, and highly performant semantic vectors for the RAG pipeline.
- **Anthropic Claude 3.5 Sonnet:** Best-in-class logical reasoning for complex negotiation scenarios, with robust support for prompt caching to enable fast, real-time streaming.
- **Deepgram:** Sub-second, highly accurate audio transcription via WebSockets, critical for the live monitor.
- **ChromaDB:** A local vector store that is free, runs effortlessly in development, and is trivial to swap for a managed solution like Pinecone at scale.
- **Vercel AI SDK:** Provides a unified abstraction for handling streaming and structured LLM outputs, greatly simplifying agent interactions.

## Local Setup

1. **Clone the repository and install dependencies:**
   ```bash
   git clone <repo-url>
   cd negotiation-copilot
   npm install
   ```

2. **Configure Environment Variables:**
   Copy the example environment file and fill it out:
   ```bash
   cp .env.local.example .env.local
   ```
   You will need 4 API keys:
   - OpenAI (for embeddings): [Sign up here](https://platform.openai.com)
   - Anthropic (for Claude 3.5): [Sign up here](https://console.anthropic.com)
   - Deepgram (for transcription): [Sign up here](https://console.deepgram.com)
   - Exa / Tavily (for web research): [Sign up here](https://exa.ai)

3. **Run the Database:**
   In a separate terminal window, start the local ChromaDB instance:
   ```bash
   npx chromadb run
   ```

4. **Start the Application:**
   ```bash
   npm run dev
   ```

## Agent Architecture

### Research Agent
Takes the basic meeting setup input and uses external search tools to scour the web for background on the counterparty. It filters out noise, synthesizes relevant findings into a structured `ResearchSummary`, and provides specific citations linking back to original sources to ensure hallucination-free intelligence.

### Strategy Agent
Ingests the output of the Research Agent alongside the user's explicit goals to formulate a comprehensive `StrategyBrief`. It identifies critical leverage points, anticipates likely counter-arguments, and outlines specific red flags, forming the strategic backbone that the rest of the application will enforce.

### Orchestrator
Acts as the state machine for the pre-meeting phase. It coordinates the sequential handoff from Research to Strategy, manages error recovery, and streams distinct progress updates back to the UI via Server-Sent Events (SSE) so the user is never left staring at a static loader.

### Monitor Agent
The high-speed live component. It ingests the cached `StrategyBrief` alongside rolling chunks of real-time transcript. By continuously cross-referencing live speech against the strategic playbook using the RAG pipeline, it yields immediate tactical advice, detects contradictions, and tracks commitments—all without blocking the audio stream.

### Recap Agent
A post-meeting debrief engine. It performs a comprehensive pass over the complete, uncompressed transcript and maps the actual events back to the original `StrategyBrief`. This allows it to definitively answer "what worked" and "what to improve," closing the analytical loop by comparing the initial theory to the executed reality.

## Known Limitations

- **Diarization Identity:** Deepgram can split speakers (Speaker 0, Speaker 1) but requires the user to manually assign "who is who" in the UI.
- **Knowledge Graph:** Currently implemented as a simple JSON-based mock structure rather than a true graph database.
- **Fine-Tuning:** The pipeline logic to export data exists, but actual fine-tuning cannot occur until a dataset of 200+ real outcomes is generated.
- **State Management:** The live `ConversationState` is currently stored in an in-memory Map, meaning it will not survive server restarts or scale natively across distributed edge functions.

## Roadmap

1. **Neo4j Integration:** Migrate the mock knowledge graph to a real graph database to accurately track complex entity relationships over time.
2. **Dedicated Reranker:** Implement a Cohere cross-encoder reranker to improve the precision of RAG retrievals during live calls.
3. **Model Fine-Tuning:** Execute the fine-tuning pipeline to generate a proprietary, localized negotiation model once the outcome dataset reaches critical mass.
4. **CRM Integration:** Add integrations for Salesforce and HubSpot to automatically pull in account history and previous deal context.
5. **Native Webhooks:** Integrate with Zoom/Teams webhooks for native audio capture, bypassing the need for local microphone permissions.

## Deployment

The frontend and serverless API routes are optimized for deployment on **Vercel**.

*Note on Database Hosting:* ChromaDB requires a persistent storage layer and cannot run inside Vercel's ephemeral serverless architecture. You must host ChromaDB separately (e.g., Chroma Cloud, AWS EC2, or Railway) and update the `CHROMA_HOST` environment variable accordingly. 

Ensure all API keys are added securely in the Vercel project dashboard before deploying.
