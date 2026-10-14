import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rag = vi.hoisted(() => ({ ingestDocument: vi.fn(), extractEntities: vi.fn(), addEntities: vi.fn() }));

vi.mock("@/lib/rag/retrieve", () => ({ ingestDocument: rag.ingestDocument }));
vi.mock("@/lib/rag/entityExtractor", () => ({ extractEntities: rag.extractEntities }));
vi.mock("@/lib/db/knowledgeGraph", () => ({ addEntities: rag.addEntities }));

import { POST } from "@/app/api/ingest/route";

function ingest(body: unknown) {
  return POST(new NextRequest("http://localhost:3000/api/ingest", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  }));
}

beforeEach(() => {
  rag.ingestDocument.mockReset().mockResolvedValue(2);
  rag.extractEntities.mockReset().mockResolvedValue([]);
  rag.addEntities.mockReset();
});

describe("POST /api/ingest", () => {
  it("keeps the server's sourceId and sourceType even if metadata tries to override them", async () => {
    const res = await ingest({
      meetingId: "m1",
      text: "Contract text",
      sourceType: "upload",
      sourceMetadata: { filename: "contract.pdf", sourceType: "research", sourceId: "spoofed" },
    });
    expect(res.status).toBe(200);
    const meta = rag.ingestDocument.mock.calls[0][2];
    expect(meta.sourceType).toBe("upload");
    expect(meta.sourceId).not.toBe("spoofed");
    expect(meta.filename).toBe("contract.pdf");
    // The entity graph links to the same source id the chunks got.
    expect(rag.extractEntities.mock.calls[0][1]).toBe(meta.sourceId);
  });

  it("rejects non-primitive metadata values", async () => {
    const res = await ingest({ meetingId: "m1", text: "x", sourceType: "upload", sourceMetadata: { filename: { toString: "x" } } });
    expect(res.status).toBe(400);
    expect(rag.ingestDocument).not.toHaveBeenCalled();
  });
});
