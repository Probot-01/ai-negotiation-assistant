/**
 * Who is speaking on the live screen. Speech-to-text tells voices apart (diarization) but
 * can't name them, so the user maps each voice on their side to a name and role. Names are
 * keyed by voice, so naming someone later relabels everything they already said.
 */

export type Side = "us" | "them";

/** The part a person plays in the deal, as the user judges it. */
export const DEAL_ROLES = ["decision maker", "champion", "blocker", "influencer"] as const;
export type DealRole = (typeof DEAL_ROLES)[number];

export interface SpeakerProfile {
  name: string;
  /** Job title, e.g. "CFO". */
  role: string;
  /** Their part in the deal; missing or empty when the user hasn't said. */
  dealRole?: DealRole | "";
}

/** Names the user gave, keyed by voice key. */
export type SpeakerNames = Record<string, SpeakerProfile>;

export interface VoicedSegment {
  /** 0/1 by channel in two-channel capture; the diarized speaker in mic-only capture. */
  speakerId: number;
  /** Diarized voice within the channel. Missing on transcripts saved before voices were kept. */
  voice?: number;
}

/**
 * Which side a segment is on. "Speaker 0 is Them" (mic-only) means the user is speaker 1;
 * every other voice is their side.
 */
export function sideOf(speakerId: number, speaker0Is: "me" | "them"): Side {
  return speakerId === (speaker0Is === "me" ? 0 : 1) ? "us" : "them";
}

/** Stable key for one voice on their side, used to look up its name. */
export function voiceKeyOf(seg: VoicedSegment): string {
  return String(seg.voice ?? seg.speakerId);
}

/** Their-side voices in the order they first spoke. */
export function theirVoices(segments: VoicedSegment[], speaker0Is: "me" | "them"): string[] {
  const keys: string[] = [];
  for (const seg of segments) {
    if (sideOf(seg.speakerId, speaker0Is) !== "them") continue;
    const key = voiceKeyOf(seg);
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

/** "Priya (CFO)", "Priya", or "" when the voice has no name. */
export function formatProfile(profile: SpeakerProfile | undefined): string {
  const name = profile?.name.trim() ?? "";
  const role = profile?.role.trim() ?? "";
  if (!name) return role;
  return role ? `${name} (${role})` : name;
}

/** "Priya, CFO" for transcript lines and the coach, where brackets already mark the speaker. */
export function plainProfile(profile: SpeakerProfile | undefined): string {
  const name = profile?.name.trim() ?? "";
  const role = profile?.role.trim() ?? "";
  return name && role ? `${name}, ${role}` : name || role;
}

/**
 * The label shown for a voice on their side: its name if given, else "Counterparty" when only
 * one voice has been heard, else "Speaker N" in order of first speaking.
 */
export function theirLabel(key: string, names: SpeakerNames, voices: string[]): string {
  const named = formatProfile(names[key]);
  if (named) return named;
  if (voices.length <= 1) return "Counterparty";
  const index = voices.indexOf(key);
  return `Speaker ${index === -1 ? voices.length + 1 : index + 1}`;
}

/** The names sent to the live coach: only voices the user actually named. */
export function namesForCoach(names: SpeakerNames): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, profile] of Object.entries(names)) {
    const label = plainProfile(profile);
    if (label) out[key] = label.slice(0, 120);
  }
  return out;
}

/** The deal roles the user set, keyed by voice, for voices that also have a name or title. */
export function rolesForCoach(names: SpeakerNames): Record<string, DealRole> {
  const out: Record<string, DealRole> = {};
  for (const [key, profile] of Object.entries(names)) {
    const role = profile.dealRole;
    if (role && (DEAL_ROLES as readonly string[]).includes(role) && plainProfile(profile)) out[key] = role;
  }
  return out;
}

const splitList = (s: string | undefined): string[] =>
  (s ?? "")
    .split(/\s*(?:,|;|\/|&|\band\b)\s*/i)
    .map(x => x.trim())
    .filter(Boolean);

/**
 * People from the meeting setup, offered as quick picks. "Priya, Raj" with roles "CFO, Procurement"
 * pairs up by position; a single role with several names goes to the first name only.
 */
export function contactsFromSetup(setup: { counterpartyContact?: string; counterpartyRole?: string } | null | undefined): SpeakerProfile[] {
  const names = splitList(setup?.counterpartyContact);
  const roles = splitList(setup?.counterpartyRole);
  if (names.length === 0) return roles.length === 1 ? [{ name: "", role: roles[0] }] : [];
  return names.map((name, i) => ({
    name,
    role: roles.length === names.length ? roles[i] : i === 0 && roles.length === 1 ? roles[0] : "",
  }));
}
