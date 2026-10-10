import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const agent = vi.hoisted(() => ({ run: vi.fn() }));
const rag = vi.hoisted(() => ({ ingestDocument: vi.fn() }));
vi.mock("@/lib/agents/RecapAgent", () => ({ RecapAgent: class { run = agent.run; } }));
vi.mock("@/lib/rag/retrieve", () => ({ ingestDocument: rag.ingestDocument }));
vi.mock("@/lib/llm", () => ({ isRateLimitError: () => false }));

import { POST } from "@/app/api/recap/route";

const valid = {
  meetingId: "m-1",
  setup: { counterpartyCompany: "Acme", meetingTopic: "Renewal" },
  strategy: { recommendedStrategy: "Hold firm" },
  fullTranscript: "Me: hello there\nCounterparty: hi",
  commitments: [],
  meetingDate: "2026-10-10",
};

const call = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/recap", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

beforeEach(() => {
  agent.run.mockReset().mockResolvedValue({ outcome: "o", whatWorked: "", whatToImprove: "", actionItems: [] });
  rag.ingestDocument.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/recap", () => {
  it("rejects an unsafe meetingId before doing anything", async () => {
    const res = await call({ ...valid, meetingId: "../../etc" });
    expect(res.status).toBe(400);
    expect(agent.run).not.toHaveBeenCalled();
    expect(rag.ingestDocument).not.toHaveBeenCalled();
  });

  it("rejects a missing strategy or a malformed meeting date", async () => {
    expect((await call({ ...valid, strategy: undefined })).status).toBe(400);
    expect((await call({ ...valid, meetingDate: "Friday" })).status).toBe(400);
  });

  it("rejects an empty transcript", async () => {
    expect((await call({ ...valid, fullTranscript: "" })).status).toBe(400);
  });

  it("passes the meeting date through to the recap", async () => {
    const res = await call(valid);
    expect(res.status).toBe(200);
    expect(agent.run.mock.calls[0][4]).toBe("2026-10-10");
  });
});
