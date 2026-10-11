import type { DealOutcome } from "@/types/agents";

/** The live deal sheet and concession log as prompt text; empty when nothing was tracked. */
export function formatDealForRecap(deal: DealOutcome | undefined): string {
  if (!deal || (deal.dealSheet.length === 0 && deal.concessions.length === 0)) return "";
  const terms = deal.dealSheet.length
    ? deal.dealSheet
        .map(t => `- ${t.term} [${t.status}] us: ${t.ourPosition || "(not stated)"} | them: ${t.theirPosition || "(not stated)"}${t.theirSpeaker ? ` (${t.theirSpeaker})` : ""}`)
        .join("\n")
    : "- None tracked.";
  const ours = deal.concessions.filter(c => c.side === "us");
  const unpaid = ours.filter(c => !c.inReturn).length;
  const log = deal.concessions.length
    ? deal.concessions
        .map(c => `- ${c.side === "us" ? "WE" : "THEY"} moved on ${c.term}: ${c.from ? `${c.from} -> ` : ""}${c.to}${c.inReturn ? ` (in return: ${c.inReturn})` : " (nothing in return)"}`)
        .join("\n")
    : "- None logged.";
  return `
FINAL DEAL SHEET (tracked live during the meeting):
${terms}

CONCESSIONS LOGGED (we gave ${ours.length}, ${unpaid} with nothing back; they gave ${deal.concessions.length - ours.length}):
${log}
`;
}
