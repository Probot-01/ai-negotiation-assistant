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

  it("rolls DTEND over month ends", () => {
    expect(buildActionItemsIcs([{ task: "x", owner: "us", dueDate: "2026-10-31" }], "m", now)).toContain("DTEND;VALUE=DATE:20261101");
  });
});
