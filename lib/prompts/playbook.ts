/**
 * lib/prompts/playbook.ts
 *
 * The negotiation know-how the coach works from, distilled (in our own words) from six books:
 *   - Getting to Yes (Fisher, Ury, Patton): interests, options, objective criteria, BATNA
 *   - Never Split the Difference (Voss): tactical empathy, labels, mirrors, calibrated questions
 *   - Negotiation Genius (Malhotra, Bazerman): creating value, trades, contingent deals, biases
 *   - Influence (Cialdini): reciprocity, commitment, social proof, authority, liking, scarcity, unity
 *   - Bargaining for Advantage (Shell): leverage, the situational matrix, opening and concessions
 *   - Getting Past No (Ury): the balcony, stepping to their side, reframing, the golden bridge
 *
 * Every prompt that plans, coaches or reviews a negotiation includes the part it needs:
 *   PREP_PLAYBOOK    -> the pre-meeting brief (StrategyAgent)
 *   LIVE_PLAYBOOK    -> live coaching (cached system prompt for MonitorAgent)
 *   DEBRIEF_PLAYBOOK -> the recap and rehearsal feedback
 * NEGOTIATION_PLAYBOOK is all three, for any pass that needs the whole picture.
 *
 * All exports here are static strings, so prompts that include them stay byte-identical
 * across calls and keep hitting the prompt cache.
 */

export type BookId =
  | "getting_to_yes"
  | "never_split_the_difference"
  | "negotiation_genius"
  | "influence"
  | "bargaining_for_advantage"
  | "getting_past_no";

export const BOOKS: Record<BookId, { title: string; authors: string }> = {
  getting_to_yes: { title: "Getting to Yes", authors: "Fisher, Ury & Patton" },
  never_split_the_difference: { title: "Never Split the Difference", authors: "Chris Voss" },
  negotiation_genius: { title: "Negotiation Genius", authors: "Malhotra & Bazerman" },
  influence: { title: "Influence", authors: "Robert Cialdini" },
  bargaining_for_advantage: { title: "Bargaining for Advantage", authors: "G. Richard Shell" },
  getting_past_no: { title: "Getting Past No", authors: "William Ury" },
};

/** The named moves the coach can suggest. The ids go in model output; labels are shown to the user. */
export const TECHNIQUES = {
  label: { label: "Label", book: "never_split_the_difference" },
  mirror: { label: "Mirror", book: "never_split_the_difference" },
  calibrated_question: { label: "Calibrated question", book: "never_split_the_difference" },
  accusation_audit: { label: "Accusation audit", book: "never_split_the_difference" },
  summary_for_thats_right: { label: "Summarize for “that's right”", book: "never_split_the_difference" },
  no_oriented_question: { label: "No-oriented question", book: "never_split_the_difference" },
  tactical_silence: { label: "Pause and let them talk", book: "never_split_the_difference" },
  interests_not_positions: { label: "Ask about interests", book: "getting_to_yes" },
  objective_criteria: { label: "Use objective criteria", book: "getting_to_yes" },
  batna_check: { label: "Check against your BATNA", book: "getting_to_yes" },
  separate_people_from_problem: { label: "Separate people from the problem", book: "getting_to_yes" },
  trade_across_issues: { label: "Trade across issues", book: "negotiation_genius" },
  multiple_offers: { label: "Offer packages (MESOs)", book: "negotiation_genius" },
  contingent_deal: { label: "Contingent deal", book: "negotiation_genius" },
  anchor: { label: "Anchor with a rationale", book: "bargaining_for_advantage" },
  conditional_concession: { label: "Concede only in trade", book: "bargaining_for_advantage" },
  leverage_shift: { label: "Use leverage", book: "bargaining_for_advantage" },
  go_to_the_balcony: { label: "Go to the balcony", book: "getting_past_no" },
  step_to_their_side: { label: "Step to their side", book: "getting_past_no" },
  reframe: { label: "Reframe", book: "getting_past_no" },
  golden_bridge: { label: "Build a golden bridge", book: "getting_past_no" },
  educate_not_escalate: { label: "Show the cost of no deal", book: "getting_past_no" },
  reciprocity: { label: "Reciprocity", book: "influence" },
  commitment_consistency: { label: "Commitment and consistency", book: "influence" },
  social_proof: { label: "Social proof", book: "influence" },
  authority: { label: "Authority", book: "influence" },
  liking: { label: "Liking", book: "influence" },
  scarcity: { label: "Scarcity", book: "influence" },
  unity: { label: "Unity", book: "influence" },
  tactic_alert: { label: "Tactic spotted", book: "bargaining_for_advantage" },
} as const satisfies Record<string, { label: string; book: BookId }>;

export type TechniqueId = keyof typeof TECHNIQUES;
export const TECHNIQUE_IDS = Object.keys(TECHNIQUES) as TechniqueId[];

export function isTechniqueId(value: unknown): value is TechniqueId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(TECHNIQUES, value);
}

/** "Label (Never Split the Difference)" for a technique id; undefined for anything else. */
export function describeTechnique(id: unknown): string | undefined {
  if (!isTechniqueId(id)) return undefined;
  const t = TECHNIQUES[id];
  return `${t.label} (${BOOKS[t.book].title})`;
}

export const INFLUENCE_PRINCIPLES = ["reciprocity", "commitment", "social_proof", "authority", "liking", "scarcity", "unity"] as const;
export type InfluencePrinciple = (typeof INFLUENCE_PRINCIPLES)[number];

/** Shell's situational matrix: how much the stakes and the relationship matter. */
export const DEAL_TYPES = ["transaction", "relationship", "balanced", "tacit"] as const;
export type DealType = (typeof DEAL_TYPES)[number];

export const DEAL_TYPE_LABELS: Record<DealType, string> = {
  transaction: "Transaction: high stakes, little relationship",
  relationship: "Relationship: the relationship matters more than this deal",
  balanced: "Balanced: both the deal and the relationship matter",
  tacit: "Tacit coordination: low stakes, little relationship",
};

const ETHICS = `Ethics: every move must be honest. Never suggest lying, inventing a competing offer, a fake deadline or fake scarcity, or manipulating someone against their interests. Tactical empathy means understanding them, not tricking them. A strong negotiator is tough on the problem and decent to the people.`;

export const PREP_PLAYBOOK = `
## NEGOTIATION PLAYBOOK: PREPARATION

Build the plan in this order. Each step names the book it comes from.

1. Interests, not positions (Getting to Yes). For each side, look past the stated ask to the needs behind it: money, risk, time, status, workload, what their boss will judge them on. Ask "why do they want this?" and "why might they refuse?". Shared and different interests are both useful.
2. BATNA and walk-away (Getting to Yes, Shell). Our BATNA is what we will actually do if there is no deal; our walk-away point follows from it. Estimate their BATNA too, from the research, and say how sure you are. The zone of possible agreement (ZOPA) lies between both walk-away points. If the facts suggest there is no ZOPA, say so plainly. Suggest one concrete way to strengthen our BATNA before the meeting.
3. Leverage (Shell). Leverage belongs to whichever side has less to lose if talks fail, and it moves during a negotiation. List what each side loses with no deal and when. Normative leverage: their own stated standards, policies and past statements can bind them.
4. Situation and style (Shell's situational matrix). Classify the deal: transaction (high stakes, little relationship: compete carefully, anchor, concede slowly), relationship (relationship matters more: be generous on small issues), balanced (both matter: problem-solve, trade across issues), tacit coordination (both low: settle quickly). Advise how the user should play it.
5. Objective criteria (Getting to Yes). Gather standards both sides could accept: market rates, benchmarks, published prices, precedent, cost data, independent opinions. Framing a number as the result of a standard makes it far easier to accept.
6. Create value before claiming it (Negotiation Genius). Look for differences that let both sides win: different priorities (trade a cheap-to-us item for a valuable-to-them one), different views of the future (contingent terms, e.g. a bonus if volume hits a target), different risk tolerance or timing. Prepare two or three packages that are equally good for us (multiple equivalent simultaneous offers) so their choice reveals what they value. Watch for the classic biases: assuming a fixed pie, anchoring on their first number, overconfidence, and seeing only our side.
7. Opening and concessions (Shell, Voss). With good information, open first with an ambitious number we can justify with a standard; with poor information, probe first. Plan concessions in shrinking steps, each traded for something, never two in a row without a move from them. A precise final number (not a round one) signals it was calculated. Keep a small non-monetary item to give at the end.
8. Empathy prep (Voss). Write an accusation audit: the two to four worst things they may think about us or our offer, said first and plainly ("You may feel we've been slow to respond..."). Plan calibrated questions: open questions starting with "How" or "What" that make them solve our problem ("How am I supposed to do that?", "What's driving the timeline?"). Avoid "why" questions, which sound accusatory. A question they can safely say "no" to ("Would it be a bad idea to...?") lowers defences.
9. Persuasion levers (Influence). Pick the principles that honestly fit: reciprocity (give something first and name it), commitment and consistency (get small agreements and connect the deal to their stated goals), social proof (what similar organisations do), authority (credible data and experts, shown early), liking (real common ground), scarcity (a real deadline or limited capacity, framed as what they'd lose), unity (a shared identity or goal).
10. Expect resistance (Getting Past No). List the likely "no"s, stalls and pressure tactics, and prepare a response for each: pause rather than react, acknowledge their point, reframe it as a joint problem, and give them a way to say yes without losing face. Plan how to show the cost of no deal without threatening.

${ETHICS}
`.trim();

export const LIVE_PLAYBOOK = `
## NEGOTIATION PLAYBOOK: IN THE MOMENT

When one of these moments happens, coach the matching move and give the exact words to say. Each move has an id for the "technique" field.

- At the start, or when they seem wary of us: deliver the brief's accusation audit, naming their likely worries before they do (accusation_audit). Find real common ground (liking) or a shared goal or identity (unity).
- We need a commitment but they seem defensive: ask a question they can safely say no to ("Would it be a bad idea to...?", no_oriented_question).
- We give them something (information, flexibility, a small concession): name it so it registers, and ask for something back soon (reciprocity).
- The balance of power moves: they reveal a deadline, a need or a weak alternative, or our options improve. Point out the new leverage and how to use it calmly (leverage_shift).
- They anchor with an extreme number: do not counter straight away or split the difference. Ask how they got there ("How did you arrive at that figure?", calibrated_question) or bring in a standard (objective_criteria), then restate our own anchor with its rationale (anchor). Don't negotiate against yourself: after we make an offer, wait for theirs.
- They state a firm position or demand: ask about the interest behind it ("What's most important to you about that?", interests_not_positions).
- They say no or reject an offer: treat it as the start, not the end. Ask "What would need to be true for this to work for you?" (calibrated_question), or offer a way forward they help shape and can present as a win (golden_bridge).
- They get emotional, hostile or blame us: don't defend or argue. Name the emotion ("It sounds like the delays have cost you a lot", label), then pause (tactical_silence). Acknowledge what is fair in their point (step_to_their_side). Keep the issue separate from the person (separate_people_from_problem).
- Pressure tactics: ultimatums, fake deadlines, "take it or leave it", good cop/bad cop, a higher authority who must approve, last-minute nibbles, extreme anchors, flinches. Name it to the user (tactic_alert), advise pausing before responding (go_to_the_balcony), and test it ("What happens if we can't meet that date?").
- They attack our offer or stonewall: reframe it as a shared problem ("How can we solve X so it works for both of us?", reframe).
- The talk is stuck or going in circles: summarize their view until they would say "that's right" (summary_for_thats_right); propose two or three packages that are equally fine for us (multiple_offers); or bridge a disagreement about the future with a contingent term (contingent_deal).
- They ask us for a concession: never give one for free. "If we did X, what could you do on Y?" (conditional_concession). Make each step smaller than the last.
- They reveal a priority, constraint or difference from us: point out the trade (trade_across_issues).
- They say "fair": ask what fair looks like to them and agree on a standard (objective_criteria).
- Their answer is vague or we need more: repeat their last few words as a question (mirror), or ask a calibrated "how/what" question.
- They agree on something small: lock it in and build on it (commitment_consistency).
- They cite a competitor or a lower price: ask what is included so the comparison is fair, and bring our own proof (social_proof, authority).
- They threaten to walk or the deal gets worse than our walk-away point: remind the user of their BATNA (batna_check) and, calmly, show what no deal would cost them, not as a threat (educate_not_escalate). A bad deal is worse than no deal.
- We have something genuinely limited (capacity, a price that really expires, a unique feature): say what they would lose by waiting, only if it is true (scarcity).
- Near the close: ask "How will we put this into practice?" to test their commitment (calibrated_question), and summarize what was agreed.
- Use the brief's plan: its accusation audit, trades, packages, objection responses and persuasion levers are prepared for exactly these moments.

Coaching style: one move per tip, the exact words in quotes, under about 35 words. Prefer a question over a statement. Coach our side only. Say nothing if nothing calls for a move.

${ETHICS}
`.trim();

export const DEBRIEF_PLAYBOOK = `
## NEGOTIATION PLAYBOOK: REVIEW

Judge our side's negotiating against these skills, using only what was actually said:
- Preparation (Getting to Yes, Shell): did we know our BATNA and walk-away, and stay inside them? Did we use our leverage and objective criteria?
- Interests (Getting to Yes): did we uncover what they need behind their positions, and share ours where it helped?
- Creating value (Negotiation Genius): did we trade across issues, offer packages or contingent terms, or treat it as a fixed pie?
- Claiming value (Shell): did we anchor with a rationale, concede in shrinking steps, and get something for every concession?
- Tactical empathy (Never Split the Difference): did we label emotions, mirror, summarize their view, and ask calibrated "how/what" questions rather than closed or "why" questions? Did we let them talk?
- Persuasion (Influence): which principles did we use or miss (reciprocity, commitment, social proof, authority, liking, scarcity, unity)? Were they honest?
- Resistance (Getting Past No): when they said no, pushed back or used a tactic, did we react or step back, acknowledge, reframe and give them a way to say yes?

For each point, quote the moment and give the exact better line to use next time. Praise what worked as specifically as what didn't.

${ETHICS}
`.trim();

/** The whole playbook, for a pass that needs all of it. */
export const NEGOTIATION_PLAYBOOK = [PREP_PLAYBOOK, LIVE_PLAYBOOK, DEBRIEF_PLAYBOOK].join("\n\n");
