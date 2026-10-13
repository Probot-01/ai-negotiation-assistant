/**
 * lib/counterparty/history.ts
 *
 * Counterparty memory: what happened in earlier meetings with the same company, built
 * from the outcomes users saved after each recap and the follow-ups that came out of them.
 */

import { getAllOutcomes, type OutcomeRecord } from "@/lib/db/outcomeStore";
import { listAllFollowUps } from "@/lib/followups/store";
import type { FollowUp } from "@/types/followup";

/** Legal suffixes and filler that shouldn't stop "Trackwise Inc." matching "trackwise". */
const COMPANY_NOISE = new Set([
  "inc", "incorporated", "llc", "ltd", "limited", "plc", "corp", "corporation", "co", "company",
  "gmbh", "ag", "sa", "bv", "pty", "pvt", "private", "group", "holdings", "the",
]);

/** Lower-case company key with punctuation and legal suffixes removed; "" when nothing is left. */
export function normalizeCompany(name: string | undefined): string {
  return (name ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !COMPANY_NOISE.has(w))
    .join(" ");
}

export interface PastMeeting {
  meetingId: string;
  date: string;
  meetingTopic: string;
  counterpartyContact: string;
  counterpartyRole: string;
  achievedGoal: string;
  finalOutcome: string;
  lessonsLearned: string;
  whatWorked: string;
  whatToImprove: string;
  /** Their likely position as the brief predicted it, to compare with what happened. */
  predictedPosition: string;
}

export interface CounterpartyHistory {
  company: string;
  meetings: PastMeeting[];
  /** Things they promised in earlier meetings and haven't been marked done. */
  openFromThem: FollowUp[];
  /** Things we promised them and haven't been marked done. */
  openFromUs: FollowUp[];
  /** How many of their earlier promises were marked done, out of all of them. */
  theirTrackRecord: { delivered: number; total: number };
  /** People on their side met before, most recent first. */
  contacts: string[];
}

function toPastMeeting(o: OutcomeRecord): PastMeeting {
  return {
    meetingId: o.meetingId,
    date: o.timestamp ?? "",
    meetingTopic: o.setup?.meetingTopic ?? "",
    counterpartyContact: o.setup?.counterpartyContact ?? "",
    counterpartyRole: o.setup?.counterpartyRole ?? "",
    achievedGoal: o.achievedGoal ?? "",
    finalOutcome: o.finalOutcome ?? "",
    lessonsLearned: o.lessonsLearned ?? "",
    whatWorked: o.recap?.whatWorked ?? "",
    whatToImprove: o.recap?.whatToImprove ?? "",
    predictedPosition: o.strategy?.theirLikelyPosition ?? "",
  };
}

/** Earlier meetings with this company, newest first. `excludeMeetingId` leaves out the current meeting. */
export function getCounterpartyHistory(company: string, excludeMeetingId?: string): CounterpartyHistory | null {
  const key = normalizeCompany(company);
  if (!key) return null;

  const outcomes = getAllOutcomes()
    .filter((o) => o.meetingId !== excludeMeetingId && normalizeCompany(o.setup?.counterpartyCompany) === key)
    .sort((a, b) => (b.timestamp ?? "").localeCompare(a.timestamp ?? ""));
  if (outcomes.length === 0) return null;

  const ids = new Set(outcomes.map((o) => o.meetingId));
  const followUps = listAllFollowUps().filter((f) => ids.has(f.meetingId));
  const theirs = followUps.filter((f) => f.side === "them");

  const contacts: string[] = [];
  for (const o of outcomes) {
    const name = o.setup?.counterpartyContact?.trim();
    if (name && !contacts.some((c) => c.toLowerCase() === name.toLowerCase())) contacts.push(name);
  }

  return {
    company: outcomes[0].setup?.counterpartyCompany || company,
    meetings: outcomes.map(toPastMeeting),
    openFromThem: theirs.filter((f) => f.status === "open"),
    openFromUs: followUps.filter((f) => f.side === "us" && f.status === "open"),
    theirTrackRecord: { delivered: theirs.filter((f) => f.status === "done").length, total: theirs.length },
    contacts,
  };
}
