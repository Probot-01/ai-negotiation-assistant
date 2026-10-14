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

const utf8Length = (s: string) => new TextEncoder().encode(s).length;

/**
 * Lines longer than 75 octets of UTF-8 are folded with CRLF + space (RFC 5545 3.1), never
 * inside a character: iterating the string yields whole code points, surrogate pairs included.
 */
function fold(line: string): string {
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  for (const char of line) {
    const size = utf8Length(char);
    if (octets + size > 75) {
      parts.push(current);
      // The continuation line's leading space counts toward its 75.
      current = " ";
      octets = 1;
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join("\r\n");
}

/**
 * A UID that is the same every time this task is exported (it depends on the meeting and the task,
 * not the date or position), so re-importing updates the event instead of adding a copy.
 */
function uidFor(meetingId: string, task: string): string {
  const key = task.trim().toLowerCase().replace(/\s+/g, " ");
  // FNV-1a with two offset bases: synchronous in the browser, and 64 bits is plenty per meeting.
  const hash = (seed: number) => {
    let h = seed;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(16).padStart(8, "0");
  };
  return `negoiq-${meetingId}-${hash(0x811c9dc5)}${hash(0x2166136b)}`;
}

function nextDay(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

export function buildActionItemsIcs(items: DatedItem[], meetingName: string, meetingId: string, now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const uidCounts = new Map<string, number>();
  const events = items
    .filter(i => /^\d{4}-\d{2}-\d{2}$/.test(i.dueDate) && !Number.isNaN(Date.parse(`${i.dueDate}T00:00:00Z`)))
    .flatMap(item => {
      // The same task twice in one export gets a numbered UID, so neither replaces the other.
      const base = uidFor(meetingId, item.task);
      const seen = uidCounts.get(base) ?? 0;
      uidCounts.set(base, seen + 1);
      return [
        "BEGIN:VEVENT",
        `UID:${base}${seen ? `-${seen}` : ""}@negotiationiq`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${item.dueDate.replace(/-/g, "")}`,
        `DTEND;VALUE=DATE:${nextDay(item.dueDate)}`,
        `SUMMARY:${escapeText(item.task)}`,
        `DESCRIPTION:${escapeText(`Owner: ${item.owner}\nFrom: ${meetingName}`)}`,
        "END:VEVENT",
      ];
    });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//NegotiationIQ//Recap//EN", "CALSCALE:GREGORIAN", ...events, "END:VCALENDAR"]
    .map(fold)
    .join("\r\n") + "\r\n";
}
