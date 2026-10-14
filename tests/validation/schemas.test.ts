import { describe, expect, it } from "vitest";
import { IngestPayloadSchema, MAX_INGEST_CHARS, QueryPayloadSchema } from "@/lib/validation/schemas";
import { MeetingSetupSchema } from "@/types/meeting";

describe("QueryPayloadSchema", () => {
  it("accepts a normal question and trims it", () => {
    const r = QueryPayloadSchema.parse({ meetingId: "abc-123", question: "  What did they say about price?  " });
    expect(r.question).toBe("What did they say about price?");
  });

  it("rejects bad meeting ids, empty and oversized questions", () => {
    expect(QueryPayloadSchema.safeParse({ meetingId: "../etc", question: "hi" }).success).toBe(false);
    expect(QueryPayloadSchema.safeParse({ meetingId: "abc", question: "   " }).success).toBe(false);
    expect(QueryPayloadSchema.safeParse({ meetingId: "abc", question: "x".repeat(2001) }).success).toBe(false);
    expect(QueryPayloadSchema.safeParse(null).success).toBe(false);
  });
});

describe("IngestPayloadSchema", () => {
  const base = { meetingId: "abc", sourceType: "upload" };

  it("accepts text up to the cap and rejects anything longer", () => {
    expect(IngestPayloadSchema.safeParse({ ...base, text: "x".repeat(MAX_INGEST_CHARS) }).success).toBe(true);
    expect(IngestPayloadSchema.safeParse({ ...base, text: "x".repeat(MAX_INGEST_CHARS + 1) }).success).toBe(false);
  });

  it("rejects unknown source types", () => {
    expect(IngestPayloadSchema.safeParse({ ...base, text: "hi", sourceType: "email" }).success).toBe(false);
  });
});

describe("IngestPayloadSchema sourceMetadata", () => {
  const base = { meetingId: "abc", sourceType: "upload", text: "hi" };

  it("allows primitive values only", () => {
    expect(IngestPayloadSchema.safeParse({ ...base, sourceMetadata: { filename: "a.pdf", pages: 3, draft: false } }).success).toBe(true);
    expect(IngestPayloadSchema.safeParse({ ...base, sourceMetadata: { nested: { a: 1 } } }).success).toBe(false);
    expect(IngestPayloadSchema.safeParse({ ...base, sourceMetadata: { list: ["a"] } }).success).toBe(false);
    expect(IngestPayloadSchema.safeParse({ ...base, sourceMetadata: { empty: null } }).success).toBe(false);
  });
});

describe("MeetingSetupSchema", () => {
  const setup = {
    userCompany: "Us", userName: "Sam", userRole: "CEO", userGoal: "Close", walkAwayCondition: "",
    priorities: ["a", "b", "c"], counterpartyCompany: "Acme", counterpartyContact: "", counterpartyRole: "", meetingTopic: "",
  };

  it("accepts normal input and rejects oversized fields", () => {
    expect(MeetingSetupSchema.safeParse(setup).success).toBe(true);
    expect(MeetingSetupSchema.safeParse({ ...setup, userName: "x".repeat(201) }).success).toBe(false);
    expect(MeetingSetupSchema.safeParse({ ...setup, counterpartyCompany: "x".repeat(201) }).success).toBe(false);
    expect(MeetingSetupSchema.safeParse({ ...setup, userGoal: "x".repeat(2001) }).success).toBe(false);
    expect(MeetingSetupSchema.safeParse({ ...setup, priorities: ["x".repeat(2001), "b", "c"] }).success).toBe(false);
    expect(MeetingSetupSchema.safeParse({ ...setup, existingNotes: "x".repeat(10_001) }).success).toBe(false);
  });
});
