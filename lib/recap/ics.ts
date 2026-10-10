/**
 * lib/recap/ics.ts
 *
 * Builds an .ics calendar file with one all-day reminder per dated action item, so follow-ups
 * from the meeting land in the user's calendar (Google, Outlook and Apple all import .ics).
 */

export interface DatedItem {
  task: string;
  owner: string;
  /** YYYY-MM-DD */
  dueDate: string;
}

/** Escapes text per RFC 5545 (backslash, semicolon, comma, newline). */
const escapeText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Lines longer than 75 characters are folded with CRLF + space. */
function fold(line: string): string {
  const parts: string[] = [];
  let rest = line;
  while (rest.length > 75) {
    parts.push(rest.slice(0, 75));
    rest = " " + rest.slice(75);
  }
  parts.push(rest);
  return parts.join("\r\n");
}

function nextDay(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

export function buildActionItemsIcs(items: DatedItem[], meetingName: string, now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const events = items
    .filter(i => /^\d{4}-\d{2}-\d{2}$/.test(i.dueDate) && !Number.isNaN(Date.parse(`${i.dueDate}T00:00:00Z`)))
    .flatMap((item, n) => [
      "BEGIN:VEVENT",
      `UID:negoiq-${stamp}-${n}@negotiationiq`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${item.dueDate.replace(/-/g, "")}`,
      `DTEND;VALUE=DATE:${nextDay(item.dueDate)}`,
      `SUMMARY:${escapeText(item.task)}`,
      `DESCRIPTION:${escapeText(`Owner: ${item.owner}\nFrom: ${meetingName}`)}`,
      "END:VEVENT",
    ]);
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//NegotiationIQ//Recap//EN", "CALSCALE:GREGORIAN", ...events, "END:VCALENDAR"]
    .map(fold)
    .join("\r\n") + "\r\n";
}
