import { describe, expect, it } from "vitest";
import { IngestPayloadSchema, MAX_INGEST_CHARS, QueryPayloadSchema } from "@/lib/validation/schemas";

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
