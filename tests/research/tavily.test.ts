import { afterEach, describe, expect, it, vi } from "vitest";
import { buildResearchQueries, dedupeSources, searchAll } from "@/lib/research/tavily";
import type { MeetingSetup } from "@/types/meeting";

const setup: MeetingSetup = {
  userCompany: "Us Inc",
  userName: "Sam",
  userRole: "Head of Sales",
  userGoal: "Close a 3-year deal",
  walkAwayCondition: "Below $40k per year",
  priorities: ["price", "term", "SLA"],
  counterpartyCompany: "Acme Corp",
  counterpartyContact: "Jane Doe",
  counterpartyRole: "VP Procurement",
  meetingTopic: "annual software renewal",
};

describe("buildResearchQueries", () => {
  it("covers news, contact, money, pricing, hiring and the meeting topic", () => {
    const queries = buildResearchQueries(setup);
    expect(queries.map((q) => q.topic)).toEqual([
      "recent_news", "contact", "financials", "pricing", "hiring", "meeting_topic",
    ]);
    expect(queries.find((q) => q.topic === "contact")?.query).toBe('"Jane Doe" VP Procurement Acme Corp');
    expect(queries.find((q) => q.topic === "recent_news")?.newsDays).toBe(90);
  });

  it("never hard-codes a year", () => {
    for (const q of buildResearchQueries(setup)) expect(q.query).not.toMatch(/20\d\d/);
  });

  it("skips the contact search when no contact is named", () => {
    const queries = buildResearchQueries({ ...setup, counterpartyContact: "  " });
    expect(queries.some((q) => q.topic === "contact")).toBe(false);
  });
});

describe("dedupeSources", () => {
  it("keeps the first source per page", () => {
    const base = { snippet: "text", sourceType: "news" as const, title: "t" };
    const out = dedupeSources([
      { ...base, id: "1", url: "https://www.acme.com/news/a/" },
      { ...base, id: "2", url: "http://acme.com/news/a?utm=x" },
      { ...base, id: "3", url: "https://acme.com/news/b" },
    ]);
    expect(out.map((s) => s.id)).toEqual(["1", "3"]);
  });
});

describe("searchAll", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("runs every search, keeps going when one fails, and reports empty topics", async () => {
    vi.stubEnv("TAVILY_API_KEY", "test-key");
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (body.query.includes("pricing")) return new Response("boom", { status: 500 });
      if (body.query.includes("hiring")) return Response.json({ results: [] });
      return Response.json({
        results: [{ title: `About ${body.query}`, url: `https://example.com/${encodeURIComponent(body.query)}`, content: "Some content", published_date: "2026-09-01" }],
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const queries = buildResearchQueries(setup);
    const { sources, emptyTopics } = await searchAll(queries);

    expect(fetchMock).toHaveBeenCalledTimes(queries.length);
    const [, firstInit] = fetchMock.mock.calls[0];
    expect((firstInit.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
    expect(JSON.parse(String(firstInit.body))).toMatchObject({ topic: "news", days: 90 });
    expect(sources).toHaveLength(queries.length - 2);
    expect(sources[0]).toMatchObject({ publishedDate: "2026-09-01", sourceType: "news", topic: "recent_news" });
    expect(emptyTopics).toEqual(["Pricing and commercial terms", "Hiring and team changes"]);
  });

  it("fails fast without an API key", async () => {
    vi.stubEnv("TAVILY_API_KEY", "");
    await expect(searchAll(buildResearchQueries(setup))).rejects.toThrow("TAVILY_API_KEY");
  });
});
