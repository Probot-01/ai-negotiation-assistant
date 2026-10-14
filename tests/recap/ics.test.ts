import { describe, expect, it } from "vitest";
import { buildActionItemsIcs } from "@/lib/recap/ics";

const now = new Date("2026-10-10T12:00:00Z");

describe("buildActionItemsIcs", () => {
  it("creates one all-day event per dated item, with escaped text and CRLF lines", () => {
    const ics = buildActionItemsIcs(
      [
        { task: "Send revised proposal, with pricing; v2", owner: "us", dueDate: "2026-10-16" },
        { task: "Bad date", owner: "them", dueDate: "Friday" },
      ],
      "Renewal with Acme",
      "m-1",
      now
    );
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain("DTSTART;VALUE=DATE:20261016");
    expect(ics).toContain("DTEND;VALUE=DATE:20261017");
    expect(ics).toContain("SUMMARY:Send revised proposal\\, with pricing\\; v2");
    expect(ics).toContain("DESCRIPTION:Owner: us\\nFrom: Renewal with Acme");
    expect(ics.split("\r\n").every(line => line.length <= 75)).toBe(true);
  });

  it("gives each task the same UID on every export, whatever its position or date", () => {
    const uids = (ics: string) => ics.split("\r\n").filter(l => l.startsWith("UID:"));
    const first = buildActionItemsIcs(
      [{ task: "Send the quote", owner: "us", dueDate: "2026-10-16" }, { task: "Book a call", owner: "them", dueDate: "2026-10-17" }],
      "m", "m-1", now
    );
    const later = buildActionItemsIcs(
      [{ task: "Book a call", owner: "them", dueDate: "2026-10-20" }, { task: "Send the  quote", owner: "us", dueDate: "2026-10-16" }],
      "m", "m-1", new Date("2026-10-12T09:00:00Z")
    );
    expect(uids(first)).toHaveLength(2);
    expect(new Set(uids(first)).size).toBe(2);
    expect([...uids(later)].sort()).toEqual([...uids(first)].sort());
    expect(uids(buildActionItemsIcs([{ task: "Send the quote", owner: "us", dueDate: "2026-10-16" }], "m", "m-2", now))[0])
      .not.toBe(uids(first)[0]);
    // The same task twice still gives two events.
    const twice = buildActionItemsIcs(
      [{ task: "Call", owner: "us", dueDate: "2026-10-16" }, { task: "Call", owner: "us", dueDate: "2026-10-18" }], "m", "m-1", now
    );
    expect(new Set(uids(twice)).size).toBe(2);
  });

  it("folds at 75 UTF-8 octets without splitting a character", () => {
    const task = "Prix révisé — envoyer 😀 le devis à l’équipe ".repeat(6);
    const ics = buildActionItemsIcs([{ task, owner: "us", dueDate: "2026-10-16" }], "m", "m-1", now);
    const lines = ics.split("\r\n").filter(Boolean);
    const encoder = new TextEncoder();
    expect(lines.every(line => encoder.encode(line).length <= 75)).toBe(true);
    // No lone surrogate halves at a fold.
    expect(lines.every(line => !/[\uD800-\uDBFF]$|^ ?[\uDC00-\uDFFF]/.test(line))).toBe(true);
    // Unfolding gives the original line back.
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain(`SUMMARY:${task}`);
  });

  it("rolls DTEND over month ends", () => {
    expect(buildActionItemsIcs([{ task: "x", owner: "us", dueDate: "2026-10-31" }], "m", "m-1", now)).toContain("DTEND;VALUE=DATE:20261101");
  });
});
