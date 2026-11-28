/**
 * Loaded into the Next.js server with `node --require` for the browser tests (see e2e/serve.mjs).
 * Replaces every outside service with an in-process fake so the tests run offline and free:
 *   - Claude (api.anthropic.com): answers built from the request's JSON schema
 *   - Tavily (api.tavily.com): two canned search results
 *   - Deepgram REST (api.deepgram.com): a project and a temporary key
 *   - ChromaDB (the "chromadb" package): an in-memory store
 *   - Local embeddings (the "@huggingface/transformers" package): deterministic hash vectors
 * Every fake call is appended to E2E_CALL_LOG (one JSON object per line) so tests can assert on them.
 */
const Module = require("module");
const fs = require("fs");

const CALL_LOG = process.env.E2E_CALL_LOG;
function logCall(service, detail) {
  if (!CALL_LOG) return;
  try {
    fs.appendFileSync(CALL_LOG, JSON.stringify({ at: new Date().toISOString(), service, ...detail }) + "\n");
  } catch {}
}

// ── Claude ────────────────────────────────────────────────────────────────

/** Builds a value that satisfies `schema`, with readable placeholder text. */
function fromSchema(schema, key = "value", depth = 0) {
  if (!schema || depth > 8) return null;
  if (schema.const !== undefined) return schema.const;
  if (Array.isArray(schema.enum)) return schema.enum[0];
  if (schema.anyOf) return fromSchema(schema.anyOf.find((s) => s.type !== "null") ?? schema.anyOf[0], key, depth + 1);
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  switch (type) {
    case "object": {
      const out = {};
      const props = schema.properties ?? {};
      for (const [k, sub] of Object.entries(props)) out[k] = fromSchema(sub, k, depth + 1);
      return out;
    }
    case "array": {
      const n = Math.min(Math.max(schema.minItems ?? 0, 5), schema.maxItems ?? 5);
      return Array.from({ length: n }, (_, i) => fromSchema(schema.items, `${key} ${i + 1}`, depth + 1));
    }
    case "string":
      if (schema.format === "date-time") return new Date().toISOString();
      if (schema.format === "date") return new Date().toISOString().slice(0, 10);
      if (schema.format === "uri") return "https://example.com/mock";
      return `Mock ${key}: a placeholder answer from the e2e fake of Claude, long enough to pass the app's checks on substantive, specific text.`.slice(0, schema.maxLength ?? Infinity);
    case "integer":
      return schema.minimum ?? 1;
    case "number":
      return schema.minimum ?? 1;
    case "boolean":
      return true;
    default:
      return null;
  }
}

function claudeMessage(body) {
  const schema = body?.output_config?.format?.schema;
  const text = schema ? JSON.stringify(fromSchema(schema)) : "Mock summary of the conversation so far.";
  const system = typeof body.system === "string" ? body.system : JSON.stringify(body.system ?? "");
  logCall("claude", { model: body.model, structured: Boolean(schema), system: system.slice(0, 200) });
  return {
    id: "msg_mock",
    type: "message",
    role: "assistant",
    model: body.model,
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  };
}

// ── fetch ─────────────────────────────────────────────────────────────────

const realFetch = globalThis.fetch;
let deepgramKeys = 0;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "request-id": "req_mock" } });

async function readBody(input, init) {
  try {
    if (init?.body != null) return JSON.parse(typeof init.body === "string" ? init.body : Buffer.from(init.body).toString());
    if (input instanceof Request) return await input.clone().json();
  } catch {}
  return {};
}

globalThis.fetch = async function mockedFetch(input, init) {
  const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url);
  if (url.hostname === "api.anthropic.com") {
    return json(claudeMessage(await readBody(input, init)));
  }
  if (url.hostname === "api.tavily.com") {
    const body = await readBody(input, init);
    logCall("tavily", { query: body.query });
    return json({
      query: body.query,
      results: [
        { title: "Acme raises Series B", url: "https://example.com/acme-series-b", content: "Acme Corp raised $40M in a Series B led by Example Ventures to expand its logistics platform.", score: 0.9, published_date: "2026-09-01" },
        { title: "Acme hiring sales leaders", url: "https://example.com/acme-jobs", content: "Acme Corp is hiring regional sales directors and says enterprise demand doubled this year.", score: 0.8 },
      ],
    });
  }
  if (url.hostname === "api.deepgram.com") {
    logCall("deepgram", { path: url.pathname });
    if (url.pathname === "/v1/projects") return json({ projects: [{ project_id: "proj_mock", name: "Mock" }] });
    if (/^\/v1\/projects\/[^/]+\/keys$/.test(url.pathname)) {
      deepgramKeys++;
      return json({ api_key_id: `key_mock_${deepgramKeys}`, key: `dg_mock_temp_key_${deepgramKeys}_${process.pid}` });
    }
    return json({ error: "not mocked" }, 404);
  }
  if (url.hostname === "huggingface.co" || url.hostname.endsWith(".hf.co")) {
    return json({ error: "network disabled in e2e" }, 503);
  }
  return realFetch(input, init);
};

// ── chromadb and @huggingface/transformers ─────────────────────────────────────

const collections = new Map();

class ChromaNotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = "ChromaNotFoundError";
  }
}

function makeCollection(name) {
  const rows = new Map();
  return {
    name,
    rows,
    async upsert({ ids, embeddings, documents, metadatas }) {
      ids.forEach((id, i) => rows.set(id, { id, embedding: embeddings?.[i], document: documents?.[i], metadata: metadatas?.[i] ?? {} }));
      logCall("chroma", { op: "upsert", collection: name, count: ids.length });
    },
    async query({ queryEmbeddings, nResults = 10 }) {
      const q = queryEmbeddings[0] ?? [];
      const scored = [...rows.values()]
        .map((r) => ({ r, d: r.embedding ? r.embedding.reduce((s, v, i) => s + (v - (q[i] ?? 0)) ** 2, 0) : 1 }))
        .sort((a, b) => a.d - b.d)
        .slice(0, nResults);
      return {
        ids: [scored.map((s) => s.r.id)],
        documents: [scored.map((s) => s.r.document)],
        metadatas: [scored.map((s) => s.r.metadata)],
        distances: [scored.map((s) => s.d)],
      };
    },
    async count() {
      return rows.size;
    },
    async get({ where } = {}) {
      // Supports the simple { field: value } filters the app uses.
      const all = [...rows.values()].filter((r) =>
        Object.entries(where ?? {}).every(([k, v]) => r.metadata?.[k] === v)
      );
      return { ids: all.map((r) => r.id), documents: all.map((r) => r.document), metadatas: all.map((r) => r.metadata) };
    },
    async delete({ ids = [] } = {}) {
      ids.forEach((id) => rows.delete(id));
      logCall("chroma", { op: "delete", collection: name, count: ids.length });
    },
  };
}

class ChromaClient {
  async getOrCreateCollection({ name }) {
    if (!collections.has(name)) collections.set(name, makeCollection(name));
    return collections.get(name);
  }
  async getCollection({ name }) {
    if (!collections.has(name)) throw new ChromaNotFoundError(`Collection ${name} does not exist.`);
    return collections.get(name);
  }
  async createCollection({ name }) {
    return this.getOrCreateCollection({ name });
  }
  async deleteCollection({ name }) {
    if (!collections.delete(name)) throw new ChromaNotFoundError(`Collection ${name} does not exist.`);
    logCall("chroma", { op: "deleteCollection", collection: name });
  }
  async listCollections({ limit = 100, offset = 0 } = {}) {
    return [...collections.values()].slice(offset, offset + limit);
  }
  async countCollections() {
    return collections.size;
  }
}

const chromaFake = { ChromaClient, ChromaNotFoundError, Collection: class {} };

function hashEmbedding(text) {
  const v = new Float32Array(384);
  for (let i = 0; i < text.length; i++) v[(text.charCodeAt(i) * 31 + i) % 384] += 1;
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}
const transformersFake = {
  env: {},
  // Like the real feature-extraction pipeline: a [count, 384] tensor, flattened row by row.
  pipeline: async () => async (input) => {
    const texts = Array.isArray(input) ? input : [input];
    const data = new Float32Array(texts.length * 384);
    texts.forEach((text, i) => data.set(hashEmbedding(String(text)), i * 384));
    return { data, dims: [texts.length, 384] };
  },
};

globalThis.__e2eFakes = { chromadb: chromaFake, transformers: transformersFake };
Module.register(require("url").pathToFileURL(require("path").join(__dirname, "loader.mjs")).href);

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "chromadb") return chromaFake;
  if (request === "@huggingface/transformers") return transformersFake;
  return originalLoad.call(this, request, parent, isMain);
};

console.log("[e2e] Outside services are mocked (Claude, Tavily, Deepgram, ChromaDB, embeddings).");
