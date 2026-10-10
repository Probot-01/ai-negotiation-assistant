/**
 * Recording consent: the announcement the user reads out or pastes before live capture,
 * and the shape of the consent record we keep per meeting.
 * Shared by the browser (consent dialog) and the server (/api/consent), so no Node imports here.
 */

export const CONSENT_METHODS = ["spoken", "chat", "both"] as const;
export type ConsentMethod = (typeof CONSENT_METHODS)[number];

export interface ConsentRecord {
  meetingId: string;
  /** How the participants were told: read aloud, posted in the meeting chat, or both. */
  method: ConsentMethod;
  /** The exact announcement shown to the user when they confirmed. */
  announcement: string;
  /** ISO time the user confirmed that everyone agreed. */
  confirmedAt: string;
}

export interface AnnouncementInput {
  userName?: string;
  userCompany?: string;
}

/** A short, plain announcement that works both spoken and pasted into a meeting chat. */
export function buildConsentAnnouncement(input: AnnouncementInput = {}): string {
  const name = input.userName?.trim();
  const company = input.userCompany?.trim();
  const who = name ? (company ? `${name} from ${company}` : name) : "I";
  const verb = name ? "is" : "am";
  return (
    `Quick note before we start: ${who} ${verb} using an AI assistant that transcribes this call ` +
    `to help with notes and follow-ups. Audio is not recorded or stored, only the text transcript. ` +
    `Is everyone OK with that? If not, I'll turn it off.`
  );
}

export function isConsentMethod(value: unknown): value is ConsentMethod {
  return typeof value === "string" && (CONSENT_METHODS as readonly string[]).includes(value);
}
