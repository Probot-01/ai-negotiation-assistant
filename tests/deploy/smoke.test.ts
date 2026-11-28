import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import { FAST_MODEL, SMART_MODEL } from "@/lib/llm";
import { CLAUDE_MODELS, loadEnv, parseEnvFile, runSmoke } from "@/scripts/smoke.mjs";

const FAKE = {
  ANTHROPIC_API_KEY: "sk-ant-fake-key-123456",
  DEEPGRAM_API_KEY: "dg-fake-key-123456",
  TAVILY_API_KEY: "tvly-fake-key-123456",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Fake fetch that answers like each real service does for a valid key. */
function healthyServices(overrides: (url: string, init?: RequestInit) => Response | undefined = () => undefined) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const override = overrides(url, init);
    if (override) return override;
    if (url.startsWith("https://api.anthropic.com/v1/messages")) return json({ id: "msg_1", content: [] });
    if (url === "https://api.deepgram.com/v1/projects") return json({ projects: [{ project_id: "proj-1" }] });
    if (url.endsWith("/keys") && init?.method === "POST") return json({ api_key_id: "k1", key: "temp-secret" });
    if (init?.method === "DELETE") return json({});
    if (url === "https://api.tavily.com/search") return json({ results: [{ url: "https://example.com" }] });
    throw new Error(`unexpected ${url}`);
  });
}

async function run(env: Record<string, string>, fetchImpl: typeof fetch) {
  const lines: string[] = [];
  const code = await runSmoke({ env, fetchImpl, log: (line: string) => lines.push(line) });
  return { code, out: lines.join("\n") };
}

describe("npm run smoke", () => {
  it("uses the same models as the app", () => {
    expect(CLAUDE_MODELS).toEqual([FAST_MODEL, SMART_MODEL]);
  });

  it("fails every service with fake keys and never prints them", async () => {
    const rejectAll = vi.fn(async () => json({ error: { message: "invalid x-api-key" } }, 401));
    const { code, out } = await run(FAKE, rejectAll as unknown as typeof fetch);
    expect(code).toBe(1);
    expect(out).toMatch(/FAIL\s+Claude\s+key rejected \(401\)/);
    expect(out).toMatch(/FAIL\s+Deepgram\s+key rejected \(401\)/);
    expect(out).toMatch(/FAIL\s+Tavily\s+key rejected \(401\)/);
    expect(out).toContain("3 of 3 services failed.");
    for (const key of Object.values(FAKE)) expect(out).not.toContain(key);
  });

  it("passes every service when the keys work", async () => {
    const fetchImpl = healthyServices();
    const { code, out } = await run(FAKE, fetchImpl as unknown as typeof fetch);
    expect(code).toBe(0);
    expect(out).toMatch(/PASS\s+Claude/);
    expect(out).toMatch(/PASS\s+Deepgram/);
    expect(out).toMatch(/PASS\s+Tavily/);
    expect(out).toContain("All services OK.");
    // Both models are called, and the temporary Deepgram key is cleaned up.
    const urls = fetchImpl.mock.calls.map(([u, init]) => `${init?.method ?? "GET"} ${u}`);
    expect(urls.filter((u) => u.includes("anthropic"))).toHaveLength(2);
    expect(urls).toContain("DELETE https://api.deepgram.com/v1/projects/proj-1/keys/k1");
    const claudeBody = JSON.parse(String(fetchImpl.mock.calls.find(([u]) => String(u).includes("anthropic"))![1]!.body));
    expect(claudeBody.max_tokens).toBe(1);
  });

  it("reports unset keys without calling anything", async () => {
    const fetchImpl = vi.fn();
    const { code, out } = await run({}, fetchImpl as unknown as typeof fetch);
    expect(code).toBe(1);
    expect(out).toContain("ANTHROPIC_API_KEY is not set");
    expect(out).toContain("DEEPGRAM_API_KEY is not set");
    expect(out).toContain("TAVILY_API_KEY is not set");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("explains a Deepgram key that can't mint browser keys", async () => {
    const fetchImpl = healthyServices((url, init) =>
      url.endsWith("/keys") && init?.method === "POST" ? json({ err_msg: "Forbidden" }, 403) : undefined
    );
    const { code, out } = await run(FAKE, fetchImpl as unknown as typeof fetch);
    expect(code).toBe(1);
    expect(out).toMatch(/FAIL\s+Deepgram\s+.*Admin or Owner/);
    expect(out).toMatch(/PASS\s+Claude/);
  });

  it("uses DEEPGRAM_PROJECT_ID instead of listing projects", async () => {
    const fetchImpl = healthyServices();
    await run({ ...FAKE, DEEPGRAM_PROJECT_ID: "proj-9" }, fetchImpl as unknown as typeof fetch);
    const urls = fetchImpl.mock.calls.map(([u]) => String(u));
    expect(urls).not.toContain("https://api.deepgram.com/v1/projects");
    expect(urls).toContain("https://api.deepgram.com/v1/projects/proj-9/keys");
  });

  it("explains a Claude account with no credit and a missing model", async () => {
    const noCredit = healthyServices((url) =>
      url.includes("anthropic")
        ? json({ error: { message: "Your credit balance is too low to access the Anthropic API." } }, 400)
        : undefined
    );
    expect((await run(FAKE, noCredit as unknown as typeof fetch)).out).toMatch(/FAIL\s+Claude\s+.*no credit/);

    const noSonnet = healthyServices((url, init) =>
      url.includes("anthropic") && String(init?.body).includes(SMART_MODEL)
        ? json({ error: { message: "model not found" } }, 404)
        : undefined
    );
    expect((await run(FAKE, noSonnet as unknown as typeof fetch)).out).toContain(`model ${SMART_MODEL} not available`);
  });

  it("turns network errors and echoed keys into safe messages", async () => {
    const fetchImpl = healthyServices((url) => {
      if (url.includes("tavily")) throw new TypeError("fetch failed");
      if (url.includes("anthropic")) return json({ error: { message: `bad key ${FAKE.ANTHROPIC_API_KEY}` } }, 500);
      return undefined;
    });
    const { out } = await run(FAKE, fetchImpl as unknown as typeof fetch);
    expect(out).toMatch(/FAIL\s+Tavily\s+could not reach the service \(fetch failed\)/);
    expect(out).toContain("bad key [key]");
    expect(out).not.toContain(FAKE.ANTHROPIC_API_KEY);
  });
});

describe("smoke env loading", () => {
  it("parses .env syntax", () => {
    expect(
      parseEnvFile('# comment\nA=1\nexport B="two words"\nC=\'x#y\'\nD=plain # note\n\nbad line\n')
    ).toEqual({ A: "1", B: "two words", C: "x#y", D: "plain" });
  });

  it("prefers the environment, then .env.local, then .env", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "smoke-env-"));
    fs.writeFileSync(path.join(dir, ".env"), "A=env\nB=env\nC=env\n");
    fs.writeFileSync(path.join(dir, ".env.local"), "B=local\nC=local\n");
    expect(loadEnv(dir, { C: "process", D: "" })).toMatchObject({ A: "env", B: "local", C: "process" });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
