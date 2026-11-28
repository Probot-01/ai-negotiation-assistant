#!/usr/bin/env node
/**
 * npm run smoke
 *
 * Checks that the Claude, Deepgram and Tavily keys work, with one small real
 * call to each service, and prints PASS or FAIL per service. Exits 1 if any fail.
 *
 * Reads keys from the environment, then .env.local and .env (the environment wins).
 * On Railway: `railway run npm run smoke` uses the service's variables.
 *
 * Cost: one 1-token message to each Claude model (a fraction of a cent), one
 * Deepgram key that expires after 60 seconds (deleted right away), and one
 * basic Tavily search (1 credit). Keys are never printed.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Keep in sync with FAST_MODEL and SMART_MODEL in lib/llm.ts (a test checks this). */
export const CLAUDE_MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5"];

const TIMEOUT_MS = 15_000;
const ANTHROPIC_VERSION = "2023-06-01";

/** Parses KEY=value lines. Supports comments, `export`, and single or double quotes. */
export function parseEnvFile(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.endsWith(quote) && value.length >= 2) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    out[match[1]] = value;
  }
  return out;
}

/**
 * process.env plus .env.local and .env from `dir`. Values already in the environment win.
 * @param {string} [dir]
 * @param {Record<string, string | undefined>} [base]
 * @returns {Record<string, string>}
 */
export function loadEnv(dir = process.cwd(), base = process.env) {
  const merged = {};
  for (const file of [".env", ".env.local"]) {
    const full = path.join(dir, file);
    if (fs.existsSync(full)) Object.assign(merged, parseEnvFile(fs.readFileSync(full, "utf8")));
  }
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && value.trim() !== "") merged[key] = value;
  }
  return merged;
}

const isSet = (value) => typeof value === "string" && value.trim().length > 0;

/** Removes any copy of a secret from text before it is printed. */
function redact(text, secrets) {
  let out = String(text);
  for (const secret of secrets) {
    if (isSet(secret) && secret.length >= 6) out = out.split(secret).join("[key]");
  }
  return out.length > 200 ? `${out.slice(0, 200)}...` : out;
}

/** The provider's own error message from a JSON error body, if it has one. */
async function errorDetail(res) {
  const text = await res.text().catch(() => "");
  try {
    const body = JSON.parse(text);
    const message =
      body?.error?.message ?? body?.err_msg ?? body?.message ?? body?.detail?.error ?? body?.detail ?? body?.error;
    if (typeof message === "string") return message;
  } catch {
    // not JSON
  }
  return text.trim();
}

async function call(fetchImpl, url, init) {
  return fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
}

function networkFailure(error) {
  const reason = error?.name === "TimeoutError" ? `no answer within ${TIMEOUT_MS / 1000}s` : error?.message ?? String(error);
  return { ok: false, detail: `could not reach the service (${reason})` };
}

/** One 1-token message per model: proves the key, billing and model access. */
export async function checkClaude(env, fetchImpl = fetch) {
  const key = env.ANTHROPIC_API_KEY;
  if (!isSet(key)) return { ok: false, detail: "ANTHROPIC_API_KEY is not set" };
  for (const model of CLAUDE_MODELS) {
    let res;
    try {
      res = await call(fetchImpl, "https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": key.trim(), "anthropic-version": ANTHROPIC_VERSION, "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
      });
    } catch (error) {
      return networkFailure(error);
    }
    if (res.ok) continue;
    const detail = await errorDetail(res);
    if (res.status === 401) return { ok: false, detail: "key rejected (401). Check ANTHROPIC_API_KEY." };
    if (res.status === 403) return { ok: false, detail: `key not allowed (403): ${detail}` };
    if (res.status === 404) return { ok: false, detail: `model ${model} not available to this key (404)` };
    if (/credit balance/i.test(detail)) return { ok: false, detail: "key works but the account has no credit. Add credit in the Claude Console." };
    return { ok: false, detail: `${model} answered ${res.status}: ${detail}` };
  }
  return { ok: true, detail: `key works with ${CLAUDE_MODELS.join(" and ")}` };
}

/**
 * Does what /api/deepgram/token does at the start of every meeting: finds the
 * project and mints a short-lived key. Then deletes that key.
 */
export async function checkDeepgram(env, fetchImpl = fetch) {
  const key = env.DEEPGRAM_API_KEY;
  if (!isSet(key)) return { ok: false, detail: "DEEPGRAM_API_KEY is not set" };
  const headers = { Authorization: `Token ${key.trim()}`, "Content-Type": "application/json" };
  try {
    let projectId = env.DEEPGRAM_PROJECT_ID?.trim();
    if (!projectId) {
      const res = await call(fetchImpl, "https://api.deepgram.com/v1/projects", { headers });
      if (res.status === 401) return { ok: false, detail: "key rejected (401). Check DEEPGRAM_API_KEY." };
      if (!res.ok) return { ok: false, detail: `listing projects answered ${res.status}: ${await errorDetail(res)}` };
      const body = await res.json();
      projectId = body?.projects?.[0]?.project_id;
      if (!projectId) return { ok: false, detail: "key works but has no Deepgram project" };
    }
    const mint = await call(fetchImpl, `https://api.deepgram.com/v1/projects/${encodeURIComponent(projectId)}/keys`, {
      method: "POST",
      headers,
      body: JSON.stringify({ comment: "NegotiationIQ smoke test", scopes: ["usage:write"], time_to_live_in_seconds: 60 }),
    });
    if (mint.status === 401) return { ok: false, detail: "key rejected (401). Check DEEPGRAM_API_KEY." };
    if (mint.status === 403) {
      return { ok: false, detail: "key works but can't create temporary keys (403). Use an Admin or Owner key." };
    }
    if (mint.status === 404) return { ok: false, detail: "project not found (404). Check DEEPGRAM_PROJECT_ID." };
    if (!mint.ok) return { ok: false, detail: `creating a temporary key answered ${mint.status}: ${await errorDetail(mint)}` };
    const minted = await mint.json();
    if (!isSet(minted?.key)) return { ok: false, detail: "Deepgram did not return a temporary key" };
    if (minted.api_key_id) {
      // Best effort: it expires in 60 seconds anyway.
      await call(fetchImpl, `https://api.deepgram.com/v1/projects/${encodeURIComponent(projectId)}/keys/${encodeURIComponent(minted.api_key_id)}`, {
        method: "DELETE",
        headers,
      }).catch(() => undefined);
    }
    return { ok: true, detail: "key works and can create temporary keys for the browser" };
  } catch (error) {
    return networkFailure(error);
  }
}

/** One basic search with one result. */
export async function checkTavily(env, fetchImpl = fetch) {
  const key = env.TAVILY_API_KEY;
  if (!isSet(key)) return { ok: false, detail: "TAVILY_API_KEY is not set (research will have no web sources)" };
  let res;
  try {
    res = await call(fetchImpl, "https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key.trim()}` },
      body: JSON.stringify({ query: "negotiation", max_results: 1, search_depth: "basic" }),
    });
  } catch (error) {
    return networkFailure(error);
  }
  if (res.status === 401) return { ok: false, detail: "key rejected (401). Check TAVILY_API_KEY." };
  if (res.status === 429 || res.status === 432 || res.status === 433) {
    return { ok: false, detail: `key works but is out of credits or rate limited (${res.status})` };
  }
  if (!res.ok) return { ok: false, detail: `search answered ${res.status}: ${await errorDetail(res)}` };
  const body = await res.json().catch(() => null);
  if (!Array.isArray(body?.results)) return { ok: false, detail: "search answered without results" };
  return { ok: true, detail: "key works" };
}

export const SERVICES = [
  { name: "Claude", check: checkClaude },
  { name: "Deepgram", check: checkDeepgram },
  { name: "Tavily", check: checkTavily },
];

/**
 * Runs every check and prints one line per service. Returns the exit code.
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, log?: (line: string) => void }} [options]
 * @returns {Promise<number>}
 */
export async function runSmoke({ env = loadEnv(), fetchImpl = fetch, log = console.log } = {}) {
  const secrets = [env.ANTHROPIC_API_KEY, env.DEEPGRAM_API_KEY, env.TAVILY_API_KEY];
  const results = await Promise.all(
    SERVICES.map(async ({ name, check }) => {
      try {
        return { name, ...(await check(env, fetchImpl)) };
      } catch (error) {
        return { name, ok: false, detail: `check crashed: ${error?.message ?? error}` };
      }
    })
  );
  log("NegotiationIQ smoke test");
  for (const r of results) {
    log(`  ${r.ok ? "PASS" : "FAIL"}  ${r.name.padEnd(9)}${redact(r.detail, secrets)}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  log(failed === 0 ? "All services OK." : `${failed} of ${results.length} services failed.`);
  return failed === 0 ? 0 : 1;
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  runSmoke({ env: loadEnv(root) }).then((code) => process.exit(code));
}
