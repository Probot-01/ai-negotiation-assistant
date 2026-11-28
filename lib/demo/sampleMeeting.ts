/**
 * lib/demo/sampleMeeting.ts
 *
 * A complete, made-up meeting for the /demo page: setup, research, strategy brief
 * and a recorded transcript. It lets a new user see the prep brief, rehearsal and
 * debrief without running research or recording audio. All companies, people and
 * figures here are fictional.
 */

import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";
import type { StrategyBrief } from "@/types/strategy";

export const DEMO_MEETING_PREFIX = "demo-";

export function newDemoMeetingId(): string {
  return `${DEMO_MEETING_PREFIX}${crypto.randomUUID()}`;
}

export function isDemoMeeting(meetingId: string | null | undefined): boolean {
  return !!meetingId && meetingId.startsWith(DEMO_MEETING_PREFIX);
}

export const DEMO_SETUP: MeetingSetup = {
  userCompany: "Brightline Logistics",
  userName: "Alex",
  userRole: "Head of Operations",
  userGoal:
    "Renew the fleet-tracking software contract for 3 years at no more than $96,000 per year, with 24/7 support included.",
  walkAwayCondition:
    "Annual price above $110,000, or any term longer than 3 years without a price cap.",
  priorities: [
    "Annual price at or below $96k",
    "24/7 support included at no extra cost",
    "Exit clause after year 1 if uptime falls below 99.5%",
  ],
  counterpartyCompany: "Trackwise",
  counterpartyContact: "Jordan Lee",
  counterpartyRole: "VP of Sales",
  meetingTopic: "Fleet-tracking software contract renewal",
  existingNotes:
    "Current contract: $88,000 per year, business-hours support only. Trackwise proposed $118,000 for the renewal. We have a quote from RouteHub at $92,000 with 24/7 support.",
};

export const DEMO_RESEARCH: ResearchSummary = {
  sources: [
    {
      id: "src-1",
      title: "Trackwise reports slower growth as fleet customers consolidate",
      url: "https://example.com/news/trackwise-growth",
      snippet:
        "Trackwise said renewals made up most of its revenue this year and that it is focused on keeping existing fleet customers.",
      publishedDate: "2026-08-14",
      sourceType: "news",
    },
    {
      id: "src-2",
      title: "Trackwise is hiring enterprise account managers",
      url: "https://example.com/jobs/trackwise-account-manager",
      snippet: "Role focus: retaining and expanding multi-year enterprise accounts ahead of fiscal year end in December.",
      publishedDate: "2026-09-02",
      sourceType: "job_posting",
    },
    {
      id: "src-3",
      title: "RouteHub launches 24/7 support for mid-size fleets",
      url: "https://example.com/news/routehub-support",
      snippet: "RouteHub now includes round-the-clock support in all plans above 150 vehicles.",
      publishedDate: "2026-07-21",
      sourceType: "news",
    },
  ],
  findings: [
    {
      claim: "Trackwise depends on renewals for most of its revenue and is prioritising retention this year.",
      supportingSourceIds: ["src-1"],
      confidence: "high",
    },
    {
      claim: "Trackwise's fiscal year ends in December, so its sales team is pushing to close multi-year deals before then.",
      supportingSourceIds: ["src-2"],
      confidence: "medium",
    },
    {
      claim: "RouteHub, a direct competitor, now includes 24/7 support for fleets of Brightline's size.",
      supportingSourceIds: ["src-3"],
      confidence: "high",
    },
  ],
  entitiesFound: [],
  gaps: ["Trackwise's current discounting policy for multi-year renewals"],
};

export const DEMO_STRATEGY: StrategyBrief = {
  situationAnalysis:
    "Brightline has used Trackwise for three years and the switching cost is real but manageable: RouteHub has quoted $92,000 with 24/7 support. Trackwise has opened at $118,000, a 34% increase, while its own growth has slowed and it depends on renewals. Its fiscal year ends in December, which gives its sales team a reason to close a multi-year deal now.\n\nThe strongest position for Brightline is to make the renewal easy to win but only on terms close to the RouteHub quote, trading contract length for price.",
  theirLikelyPosition:
    "Jordan will defend the $118,000 figure by pointing to new features, then offer a modest discount (5 to 10%) in exchange for a longer term, and will try to sell 24/7 support as a paid add-on.",
  theirConstraints: [
    "Needs renewals to hit this year's targets",
    "Fiscal year ends in December",
    "Losing an account to RouteHub would be visible internally",
  ],
  ourLeveragePoints: [
    "A written RouteHub quote at $92,000 with 24/7 support",
    "A three-year commitment is worth a lot to Trackwise before year end",
    "Three years of on-time payments and a reference-able account",
  ],
  recommendedStrategy:
    "Open by anchoring on the RouteHub quote without threatening to leave. Ask what is driving the increase before naming a number. Offer the three-year term only in exchange for price at or below $96,000 and 24/7 support included. If they hold above $105,000, pause and say you need to compare options internally.",
  suggestedQuestions: [
    "What's driving the 34% increase on our renewal?",
    "Which of the new features are included at that price, and which are add-ons?",
    "What flexibility do you have if we commit to three years?",
    "How does 24/7 support work for your other customers our size?",
    "What would need to be true for you to close this before December?",
  ],
  redFlags: [
    "They bundle 24/7 support as a paid add-on after agreeing a headline price",
    "They push for a 5-year term without a price cap",
    "They create urgency with an expiring discount that only lasts until Friday",
  ],
  batnaReminder:
    "If the price stays above $105,000, the RouteHub quote at $92,000 with 24/7 support is a real alternative; migration would take about six weeks.",
  plan: {
    dealType: "balanced",
    styleAdvice:
      "Both the price and a working relationship matter: you rely on Trackwise day to day and may renew again. Problem-solve and trade across issues rather than haggle on price alone, but stay firm on the numbers.",
    ourBatna: "Move to RouteHub at $92,000 a year with 24/7 support, accepting about six weeks of migration work.",
    theirBatna:
      "Lose a three-year account to a competitor before their fiscal year ends. Fairly sure this hurts them: renewals drive their targets.",
    zopa:
      "Roughly $92,000 to $110,000 a year. Their floor is unknown but likely near the RouteHub price for a three-year commitment; your limit is $110,000.",
    interests: {
      ours: ["Predictable cost below $96k", "24/7 support for night shifts", "A way out if uptime drops", "No disruptive migration"],
      theirs: ["Hit renewal targets before December", "Keep a reference account", "Protect list price on new modules", "A longer commitment"],
    },
    objectiveCriteria: [
      "RouteHub's written quote of $92,000 including 24/7 support",
      "The current contract price of $88,000",
      "Industry-standard 99.5% uptime commitments",
    ],
    tradeOffs: [
      { give: "A three-year term", get: "Price at or below $96,000", why: "Term length is worth more to them before year end than to you." },
      { give: "A case study and reference calls", get: "24/7 support included", why: "Costs you little; helps their sales team." },
      { give: "Signing before their quarter closes", get: "The uptime exit clause", why: "Timing matters to them; the clause protects you." },
    ],
    openingOffer:
      "Open at $90,000 a year for three years with 24/7 support included, justified by the RouteHub quote and the current $88,000 price.",
    concessionPlan: [
      "Move to $93,000 only in return for 24/7 support included",
      "Move to $95,000 only in return for the uptime exit clause",
      "Settle at $95,800 and offer a case study as the final sweetener",
    ],
    packages: [
      "$96,000 for 3 years, 24/7 support included, uptime exit clause",
      "$92,000 for 3 years with business-hours support and a support upgrade at cost",
      "$94,000 for 3 years, 24/7 support, and a case study and two reference calls",
    ],
    accusationAudit: [
      "You might feel we're using the RouteHub quote to squeeze you.",
      "It may seem like we don't value the new features you've built.",
      "You probably think we've left this late in your quarter.",
    ],
    objections: [
      {
        objection: "Migrations are painful, you won't really switch.",
        response:
          "Acknowledge it's real work, then say calmly that the six-week plan is already scoped and ask: \"What would make staying the obvious choice for us?\"",
      },
      {
        objection: "This price is only good until Friday.",
        response:
          "Ask what happens to the offer after Friday, and say you'd rather get the terms right than rush; offer to sign quickly once price, support and the clause are agreed.",
      },
    ],
    persuasion: [
      { principle: "reciprocity", move: "Offer the case study first, and name it as something you're glad to do for them." },
      { principle: "commitment", move: "Get Jordan to agree early that reliable 24/7 support matters for a fleet your size." },
      { principle: "social_proof", move: "Ask how other customers your size get 24/7 support included." },
    ],
  },
};

/** In the same "Me:" / "Counterparty:" format the live meeting produces. */
export const DEMO_TRANSCRIPT = `Counterparty: Thanks for making the time, Alex. We're glad to keep working together. For the renewal we've put together a package at $118,000 a year, which reflects the route optimisation and driver safety features we've shipped.
Me: Thanks, Jordan. We've been happy with the platform. Before we talk numbers, can you walk me through what's driving a 34% increase?
Counterparty: Mostly the new modules. Route optimisation alone saves fleets your size a lot in fuel. And our costs have gone up too.
Me: Understood. To be transparent, we've had a quote from RouteHub at $92,000 that includes 24/7 support, which is something we don't have today.
Counterparty: RouteHub is a solid product, but migrations are painful. I could probably bring it down to $110,000 if you sign for five years.
Me: Five years is longer than we want without a price cap. We could do three years if the price works.
Counterparty: For three years I could get to $104,000. 24/7 support would be an extra $9,000 a year.
Me: That puts us at $113,000 with support, which is above what we can do. What flexibility do you have on support if we commit to three years?
Counterparty: If you can sign before the end of next week, I can include 24/7 support and do $100,000 a year for three years.
Me: That's closer. We'd need $96,000 and an exit clause if uptime drops below 99.5% after the first year.
Counterparty: I can't do $96,000. I could do $98,000 with the uptime clause, but I need a signature by the 20th.
Me: Let me take $98,000 with 24/7 support and the uptime clause back to our finance team. I'll confirm by Thursday.
Counterparty: Great. I'll send over the revised proposal with those terms by tomorrow afternoon.`;
