import fs from "fs";
import os from "os";
import path from "path";
import { randomUUID } from "crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rag = vi.hoisted(() => ({ ingestDocument: vi.fn() }));
vi.mock("@/lib/rag/retrieve", () => ({ ingestDocument: rag.ingestDocument }));

let tmpRoot: string;
let POST: typeof import("@/app/api/outcome/route").POST;

beforeEach(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  rag.ingestDocument.mockReset().mockResolvedValue(undefined);
  vi.resetModules();
  ({ POST } = await import("@/app/api/outcome/route"));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/outcome", { method: "POST", body: JSON.stringify(body) }));

const valid = (meetingId: string) => ({
  meetingId,
  achievedGoal: "Partially",
  finalOutcome: "12% off for two years",
  setup: { counterpartyCompany: "Acme" },
  strategy: {},
  recap: { outcome: "x" },
});

const saved = (id: string) => path.join(tmpRoot, "data", "outcomes", `${id}.json`);

describe("POST /api/outcome", () => {
  it("saves the outcome", async () => {
    const id = randomUUID();
    const res = await post(valid(id));
    expect(res.status).toBe(200);
    expect(JSON.parse(fs.readFileSync(saved(id), "utf8")).finalOutcome).toBe("12% off for two years");
  });

  it("still saves the outcome when ChromaDB is down", async () => {
    rag.ingestDocument.mockRejectedValue(new Error("ECONNREFUSED"));
    const id = randomUUID();
    const res = await post(valid(id));
    expect(res.status).toBe(200);
    expect(fs.existsSync(saved(id))).toBe(true);
  });

  it("rejects a bad meeting id or an unknown goal answer", async () => {
    expect((await post(valid("../../package"))).status).toBe(400);
    expect((await post({ ...valid(randomUUID()), achievedGoal: "Maybe" })).status).toBe(400);
  });
});
