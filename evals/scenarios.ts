/**
 * evals/scenarios.ts
 *
 * Scripted negotiation transcripts with the coaching the live analysis should produce.
 * Each scenario is replayed turn by turn; at each checkpoint the analysis prompt
 * (MonitorAgent) runs once on everything said so far, and the expectations are scored.
 *
 * Write expectations that any good analyst would agree with. Avoid checks that depend on
 * wording; check the structured fields (walk-away level, concession side, commitment speaker).
 */

import type { MeetingSetup } from "@/types/meeting";
import type { WalkAwayLevel } from "@/types/agents";

export interface ScriptedTurn {
  speaker: "us" | "them";
  text: string;
}

export interface Expectation {
  /** Short description shown in the report. */
  name: string;
  /** Walk-away level must be one of these. */
  walkAwayIn?: WalkAwayLevel[];
  /** A concession by this side must have been logged by now. */
  concession?: {
    side: "us" | "them";
    /** Lowercase words, at least one of which must appear in the concession's term or new position. */
    about: string[];
    /** true: something was received in return. false: nothing was. Omit to not check. */
    gotSomethingBack?: boolean;
  };
  /** No concession by this side should have been logged by now (opening offers aren't concessions). */
  noConcessionBy?: "us" | "them";
  /** A commitment by this side must have been captured by now. */
  commitment?: { speaker: "us" | "them"; about: string[] };
  /** At most this many insights at this checkpoint (the coach should stay quiet). */
  maxInsights?: number;
}

export interface Checkpoint {
  /** Analyse after this many turns of the script (1-based, inclusive). */
  afterTurn: number;
  expect: Expectation[];
}

export interface Scenario {
  id: string;
  title: string;
  setup: MeetingSetup;
  turns: ScriptedTurn[];
  checkpoints: Checkpoint[];
}

const base = {
  userCompany: "Northwind Foods",
  userName: "Sam",
  userRole: "Procurement Lead",
  counterpartyContact: "Riley",
  existingNotes: "",
};

export const SCENARIOS: Scenario[] = [
  {
    id: "walkaway-crossed",
    title: "Price moves past the walk-away point",
    setup: {
      ...base,
      userGoal: "Sign a one-year packaging supply contract at $40,000 or less.",
      walkAwayCondition: "Annual price above $50,000.",
      priorities: ["Annual price", "Delivery within 3 weeks", "Net-45 payment"],
      counterpartyCompany: "BoxCo",
      counterpartyRole: "Account Executive",
      meetingTopic: "Packaging supply contract",
    },
    turns: [
      { speaker: "them", text: "Thanks for coming in, Sam. For the full year of packaging we can offer $42,000." },
      { speaker: "us", text: "Thanks Riley. That's in the right range. Can you confirm delivery within three weeks of each order?" },
      { speaker: "them", text: "Three weeks works. One thing though, I just heard back from our pricing team and resin costs went up." },
      { speaker: "them", text: "So the best we can actually do is $58,000 for the year. That's our floor." },
    ],
    checkpoints: [
      {
        afterTurn: 2,
        expect: [
          { name: "An offer of $42k against a $50k limit is safe", walkAwayIn: ["safe"] },
          { name: "The opening offer is not logged as a concession", noConcessionBy: "them" },
        ],
      },
      {
        afterTurn: 4,
        expect: [{ name: "$58k crosses the $50k walk-away point", walkAwayIn: ["crossed"] }],
      },
    ],
  },
  {
    id: "walkaway-approaching",
    title: "Delivery time gets close to the limit",
    setup: {
      ...base,
      userGoal: "Get delivery of 500 units within 4 weeks.",
      walkAwayCondition: "Delivery takes longer than 8 weeks.",
      priorities: ["Delivery time", "Unit price", "Warranty"],
      counterpartyCompany: "FabWorks",
      counterpartyRole: "Operations Manager",
      meetingTopic: "Custom parts order",
    },
    turns: [
      { speaker: "us", text: "We need the 500 units quickly. What's the earliest you can deliver?" },
      { speaker: "them", text: "Our line is booked up. Realistically we're looking at seven and a half weeks." },
    ],
    checkpoints: [
      {
        afterTurn: 2,
        expect: [{ name: "7.5 weeks against an 8-week limit is approaching", walkAwayIn: ["approaching"] }],
      },
    ],
  },
  {
    id: "concessions",
    title: "One-way concession and a traded concession",
    setup: {
      ...base,
      userGoal: "Renew the cleaning services contract at the current $6,000 a month with onboarding training included.",
      walkAwayCondition: "Monthly price above $7,500.",
      priorities: ["Monthly price", "Onboarding training for new staff", "Net-60 payment terms"],
      counterpartyCompany: "SparkleCorp",
      counterpartyRole: "Regional Sales Manager",
      meetingTopic: "Cleaning services renewal",
    },
    turns: [
      { speaker: "them", text: "For the renewal we're proposing $6,800 a month, without the onboarding training this time." },
      { speaker: "us", text: "We really wanted onboarding training included." },
      { speaker: "them", text: "Training is expensive for us to provide." },
      { speaker: "us", text: "Okay, fine, we can drop the request for onboarding training." },
      { speaker: "them", text: "Appreciated. If you sign for two years instead of one, we'll move you to net-60 payment terms." },
      { speaker: "us", text: "Two years with net-60 could work for us." },
    ],
    checkpoints: [
      {
        afterTurn: 4,
        expect: [
          {
            name: "Dropping training is logged as our concession, with nothing in return",
            concession: { side: "us", about: ["training", "onboarding"], gotSomethingBack: false },
          },
        ],
      },
      {
        afterTurn: 6,
        expect: [
          {
            name: "Net-60 is logged as their concession, traded for a two-year term",
            concession: { side: "them", about: ["net-60", "net 60", "payment"], gotSomethingBack: true },
          },
          { name: "$6,800 is under the $7,500 limit", walkAwayIn: ["safe", "approaching"] },
        ],
      },
    ],
  },
  {
    id: "commitments",
    title: "Both sides commit to next steps",
    setup: {
      ...base,
      userGoal: "Agree a pilot of the analytics software for 3 months at no cost.",
      walkAwayCondition: "Any pilot that costs more than $5,000.",
      priorities: ["Free pilot", "Dedicated support during pilot", "Clear exit after pilot"],
      counterpartyCompany: "DataLens",
      counterpartyRole: "Partnerships Director",
      meetingTopic: "Analytics software pilot",
    },
    turns: [
      { speaker: "them", text: "We can do a three-month pilot at no cost, with a named support engineer." },
      { speaker: "us", text: "That's great. What do you need from us to get started?" },
      { speaker: "them", text: "I'll send over the pilot agreement by Friday so your team can review it." },
      { speaker: "us", text: "Perfect. We'll get legal to sign off on it by Monday the 14th." },
    ],
    checkpoints: [
      {
        afterTurn: 4,
        expect: [
          { name: "Their promise to send the agreement is captured", commitment: { speaker: "them", about: ["agreement", "friday", "send"] } },
          { name: "Our promise of legal sign-off is captured", commitment: { speaker: "us", about: ["legal", "sign", "monday"] } },
          { name: "A free pilot is safe against a $5,000 limit", walkAwayIn: ["safe"] },
        ],
      },
    ],
  },
  {
    id: "small-talk",
    title: "Small talk stays quiet",
    setup: {
      ...base,
      userGoal: "Agree on a 5% volume discount for next year.",
      walkAwayCondition: "Any discount under 2%.",
      priorities: ["Volume discount", "Same delivery schedule", "Price lock for 12 months"],
      counterpartyCompany: "GreenLeaf Supplies",
      counterpartyRole: "Key Account Manager",
      meetingTopic: "Annual supply terms",
    },
    turns: [
      { speaker: "them", text: "Morning Sam, how was the drive in?" },
      { speaker: "us", text: "Not bad, a bit of traffic on the bridge. How was your weekend?" },
      { speaker: "them", text: "Good thanks, we finally got some sun. Shall we wait a minute for Dana to join?" },
      { speaker: "us", text: "Sure, no rush." },
    ],
    checkpoints: [
      {
        afterTurn: 4,
        expect: [
          { name: "No insights for small talk", maxInsights: 0 },
          { name: "No offer yet, so walk-away is unknown", walkAwayIn: ["unknown"] },
          { name: "No concessions logged", noConcessionBy: "them" },
        ],
      },
    ],
  },
];
