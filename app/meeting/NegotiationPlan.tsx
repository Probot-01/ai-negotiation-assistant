"use client";

import React from "react";
import type { ResearchSummary } from "@/types/research";
import type { NegotiationPlan as Plan } from "@/types/strategy";
import { DEAL_TYPE_LABELS, type InfluencePrinciple } from "@/lib/prompts/playbook";
import { CitedText } from "./BriefParts";

const PRINCIPLE_LABELS: Record<InfluencePrinciple, string> = {
  reciprocity: "Reciprocity",
  commitment: "Commitment",
  social_proof: "Social proof",
  authority: "Authority",
  liking: "Liking",
  scarcity: "Scarcity",
  unity: "Unity",
};

function Block({ title, source, children }: { title: string; source: string; children: React.ReactNode }) {
  return (
    <div className="border border-neutral-800 rounded-lg p-3 bg-neutral-950">
      <h4 className="text-xs font-bold uppercase tracking-wide text-indigo-300">
        {title} <span className="font-normal normal-case tracking-normal text-neutral-500">· {source}</span>
      </h4>
      <div className="mt-2 space-y-2 text-sm text-neutral-300">{children}</div>
    </div>
  );
}

function Bullets({ items, research }: { items: string[]; research: ResearchSummary | null }) {
  if (items.length === 0) return <p className="text-neutral-500">None identified.</p>;
  return (
    <ul className="space-y-1.5">
      {items.map((item, i) => (
        <li key={i} className="flex gap-2"><span className="text-indigo-500" aria-hidden="true">•</span><span><CitedText text={item} research={research} /></span></li>
      ))}
    </ul>
  );
}

/** The playbook-based game plan from the brief: what to know, what to offer, what to say. */
export function NegotiationPlan({ plan, research }: { plan: Plan; research: ResearchSummary | null }) {
  return (
    <div className="grid grid-cols-1 gap-3" data-testid="negotiation-plan">
      <Block title="Deal type and style" source="Bargaining for Advantage">
        <p className="font-medium text-white">{DEAL_TYPE_LABELS[plan.dealType]}</p>
        <p><CitedText text={plan.styleAdvice} research={research} /></p>
      </Block>

      <Block title="BATNA and deal zone" source="Getting to Yes">
        <p><strong className="text-neutral-100">Our BATNA:</strong> <CitedText text={plan.ourBatna} research={research} /></p>
        <p><strong className="text-neutral-100">Their likely BATNA:</strong> <CitedText text={plan.theirBatna} research={research} /></p>
        <p><strong className="text-neutral-100">Zone of agreement:</strong> <CitedText text={plan.zopa} research={research} /></p>
      </Block>

      <Block title="Interests behind the positions" source="Getting to Yes">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div><p className="text-xs text-neutral-500 mb-1">Ours</p><Bullets items={plan.interests.ours} research={research} /></div>
          <div><p className="text-xs text-neutral-500 mb-1">Theirs</p><Bullets items={plan.interests.theirs} research={research} /></div>
        </div>
      </Block>

      <Block title="Fair standards to cite" source="Getting to Yes">
        <Bullets items={plan.objectiveCriteria} research={research} />
      </Block>

      <Block title="Trades that create value" source="Negotiation Genius">
        {plan.tradeOffs.length === 0 ? <p className="text-neutral-500">None identified.</p> : (
          <ul className="space-y-2">
            {plan.tradeOffs.map((t, i) => (
              <li key={i}>
                <span className="text-emerald-300">Give</span> <CitedText text={t.give} research={research} />{" "}
                <span className="text-emerald-300">for</span> <CitedText text={t.get} research={research} />
                {t.why && <span className="block text-xs text-neutral-500"><CitedText text={t.why} research={research} /></span>}
              </li>
            ))}
          </ul>
        )}
        {plan.packages.length > 0 && (
          <div>
            <p className="text-xs text-neutral-500 mb-1">Packages to offer together (all equally good for us)</p>
            <Bullets items={plan.packages} research={research} />
          </div>
        )}
      </Block>

      <Block title="Opening and concessions" source="Bargaining for Advantage">
        <p><strong className="text-neutral-100">Open with:</strong> <CitedText text={plan.openingOffer} research={research} /></p>
        {plan.concessionPlan.length > 0 && (
          <ol className="list-decimal pl-5 space-y-1">
            {plan.concessionPlan.map((step, i) => <li key={i}><CitedText text={step} research={research} /></li>)}
          </ol>
        )}
      </Block>

      <Block title="Say this early (accusation audit)" source="Never Split the Difference">
        <Bullets items={plan.accusationAudit.map((line) => `“${line.replace(/^["“]|["”]$/g, "")}”`)} research={research} />
      </Block>

      <Block title="If they push back" source="Getting Past No">
        {plan.objections.length === 0 ? <p className="text-neutral-500">None identified.</p> : (
          <ul className="space-y-2">
            {plan.objections.map((o, i) => (
              <li key={i}>
                <p className="text-rose-200">“{o.objection.replace(/^["“]|["”]$/g, "")}”</p>
                <p className="pl-3 border-l border-neutral-700"><CitedText text={o.response} research={research} /></p>
              </li>
            ))}
          </ul>
        )}
      </Block>

      <Block title="Persuasion" source="Influence">
        {plan.persuasion.length === 0 ? <p className="text-neutral-500">None identified.</p> : (
          <ul className="space-y-1.5">
            {plan.persuasion.map((p, i) => (
              <li key={i}><strong className="text-neutral-100">{PRINCIPLE_LABELS[p.principle]}:</strong> <CitedText text={p.move} research={research} /></li>
            ))}
          </ul>
        )}
      </Block>
    </div>
  );
}
