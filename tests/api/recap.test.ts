import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const agent = vi.hoisted(() => ({ run: vi.fn() }));
const rag = vi.hoisted(() => ({ ingestDocument: vi.fn() }));
vi.mock("@/lib/agents/RecapAgent", () => ({ RecapAgent: class { run = agent.run; } }));
vi.mock("@/lib/rag/retrieve", () => ({ ingestDocument: rag.ingestDocument }));
vi.mock("@/lib/llm", () => ({ isRateLimitError: () => false }));
const store = vi.hoisted(() => ({ saveFollowUpsFromRecap: vi.fn(), readFollowUps: vi.fn() }));
vi.mock("@/lib/followups/store", () => ({ saveFollowUpsFromRecap: store.saveFollowUpsFromRecap, readFollowUps: store.readFollowUps }));
const recapStore = vi.hoisted(() => ({ saveRecap: vi.fn(), readRecap: vi.fn() }));
vi.mock("@/lib/recap/store", () => recapStore);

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
  store.saveFollowUpsFromRecap.mockReset().mockReturnValue([]);
  recapStore.saveRecap.mockReset().mockReturnValue({ recap: {}, generatedAt: "2026-10-10T12:00:00.000Z" });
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

  it("indexes the recap under a fixed source id, so regenerating overwrites it", async () => {
    await call(valid);
    expect(rag.ingestDocument.mock.calls[0][2]).toMatchObject({ sourceId: "transcript", sourceType: "recap" });
    expect(rag.ingestDocument.mock.calls[0][3]).toEqual({ replaceSource: true });
  });
});

describe("POST /api/recap with the live deal", () => {
  const dealSheet = [
    { term: "Price", category: "price", ourPosition: "$50k", theirPosition: "$42k", status: "open", updatedAt: "2026-10-10T12:00:00Z" },
  ];
  const concessions = [
    { id: "c1", side: "us", term: "Price", from: "$55k", to: "$50k", inReturn: "", timestamp: "2026-10-10T12:00:00Z" },
  ];

  it("passes the deal sheet and concessions to the recap and keeps them with the meeting history", async () => {
    const res = await call({ ...valid, dealSheet, concessions });
    expect(res.status).toBe(200);
    expect(agent.run.mock.calls[0][5]).toEqual({ dealSheet, concessions, people: [] });
    expect(rag.ingestDocument.mock.calls[0][1]).toContain("- Price [open] us: $50k | them: $42k");
  });

  it("passes the people on their side with their part in the deal", async () => {
    const people = [
      { name: "Priya, CFO", dealRole: "decision maker", stance: "resistant", caresAbout: "price certainty", updatedAt: "2026-10-10T12:00:00Z" },
    ];
    const res = await call({ ...valid, dealSheet, concessions, people });
    expect(res.status).toBe(200);
    expect(agent.run.mock.calls[0][5].people).toEqual(people);
    expect(rag.ingestDocument.mock.calls[0][1]).toContain("- Priya, CFO [decision maker]: resistant, cares about price certainty");
    expect((await call({ ...valid, people: [{ ...people[0], dealRole: "boss" }] })).status).toBe(400);
  });

  it("still works without them (older browsers) and rejects a malformed term", async () => {
    expect((await call(valid)).status).toBe(200);
    expect(agent.run.mock.calls[0][5]).toEqual({ dealSheet: [], concessions: [], people: [] });
    expect((await call({ ...valid, dealSheet: [{ term: "Price", status: "done" }] })).status).toBe(400);
  });
});

describe("POST /api/recap follow-ups", () => {
  const actionItems = [{ task: "Send the revised quote", owner: "Acme", side: "them", dueDate: "2026-10-14" }];

  it("saves the action items for tracking and returns them with ids", async () => {
    agent.run.mockResolvedValue({ outcome: "o", whatWorked: "", whatToImprove: "", actionItems });
    store.saveFollowUpsFromRecap.mockReturnValue([{ id: "f1", task: "Send the revised quote" }]);
    const res = await call(valid);
    expect(res.status).toBe(200);
    expect(store.saveFollowUpsFromRecap).toHaveBeenCalledWith("m-1", "Renewal with Acme", actionItems);
    expect((await res.json()).followUps).toEqual([{ id: "f1", task: "Send the revised quote" }]);
  });

  it("still returns the recap when saving them fails", async () => {
    store.saveFollowUpsFromRecap.mockImplementation(() => {
      throw new Error("disk full");
    });
    const res = await call(valid);
    expect(res.status).toBe(200);
    expect((await res.json()).outcome).toBe("o");
  });
});
