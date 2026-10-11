"use client";

import React, { useEffect, useState } from "react";
import { DEAL_ROLES, formatProfile, type DealRole, type SpeakerNames as Names, type SpeakerProfile } from "@/lib/context/speakers";
import type { PersonRead, Stance } from "@/types/agents";

interface Props {
  /** Voices heard on their side, in order of first speaking. */
  voices: string[];
  names: Names;
  /** People from the meeting setup, offered as one-click picks. */
  contacts: SpeakerProfile[];
  /** The last thing each voice said, to help tell them apart. */
  lastSaid: Record<string, string>;
  /** The coach's read of each named voice, when it has one. */
  reads?: Record<string, PersonRead>;
  onChange: (voice: string, profile: SpeakerProfile) => void;
}

const STANCE_STYLES: Record<Stance, string> = {
  supportive: "bg-emerald-900/50 text-emerald-300",
  neutral: "bg-neutral-800 text-neutral-300",
  resistant: "bg-rose-900/50 text-rose-300",
  unclear: "bg-neutral-800 text-neutral-500",
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const inputClass =
  "w-full min-w-0 bg-neutral-950 border border-neutral-800 rounded px-2 py-1 text-xs text-neutral-200 outline-none focus:border-indigo-500";

/** Lets the user put a name and role on each voice on the other side of a group call. */
export function SpeakerNames({ voices, names, contacts, lastSaid, reads = {}, onChange }: Props) {
  const unnamed = voices.filter(v => !formatProfile(names[v])).length;
  const resistant = voices.filter(v => reads[v]?.stance === "resistant").length;
  // Opens on its own when a second voice shows up unnamed, and stays open while the user fills
  // it in (it used to close on the first letter of the last name); the user can close it.
  const [open, setOpen] = useState<boolean | null>(null);
  const shouldAutoOpen = voices.length > 1 && unnamed > 0;
  useEffect(() => {
    if (open === null && shouldAutoOpen) setOpen(true);
  }, [open, shouldAutoOpen]);
  const isOpen = open ?? shouldAutoOpen;

  if (voices.length === 0) return null;

  const used = new Set(voices.map(v => names[v]?.name.trim().toLowerCase()).filter(Boolean));

  return (
    <div className="border-b border-neutral-800 bg-neutral-900/60 text-xs">
      <button
        type="button"
        onClick={() => setOpen(!isOpen)}
        aria-expanded={isOpen}
        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-neutral-400 hover:text-neutral-200"
      >
        <span>
          Their side: {voices.length} {voices.length === 1 ? "voice" : "voices"}
          {unnamed > 0 && voices.length > 1 && <span className="text-amber-400/80"> · {unnamed} unnamed</span>}
          {resistant > 0 && <span className="text-rose-400/80"> · {resistant} resistant</span>}
        </span>
        <span aria-hidden>{isOpen ? "▴" : "▾"}</span>
      </button>
      {isOpen && (
        <ul className="space-y-2 px-3 pb-3">
          {voices.map((voice, i) => {
            const profile = names[voice] ?? { name: "", role: "" };
            const picks = contacts.filter(c => c.name && !used.has(c.name.toLowerCase()));
            const read = reads[voice];
            return (
              <li key={voice} className="rounded-lg border border-neutral-800 bg-neutral-950/40 p-2">
                <div className="mb-1 flex items-baseline justify-between gap-2">
                  <span className="font-semibold text-neutral-300">Speaker {i + 1}</span>
                  {lastSaid[voice] && (
                    <span className="truncate italic text-neutral-500" title={lastSaid[voice]}>
                      “{lastSaid[voice]}”
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    aria-label={`Speaker ${i + 1} name`}
                    placeholder="Name"
                    value={profile.name}
                    maxLength={60}
                    onChange={e => onChange(voice, { ...profile, name: e.target.value })}
                    className={inputClass}
                  />
                  <input
                    aria-label={`Speaker ${i + 1} role`}
                    placeholder="Role"
                    value={profile.role}
                    maxLength={50}
                    onChange={e => onChange(voice, { ...profile, role: e.target.value })}
                    className={inputClass}
                  />
                  <select
                    aria-label={`Speaker ${i + 1} part in the deal`}
                    value={profile.dealRole ?? ""}
                    onChange={e => onChange(voice, { ...profile, dealRole: e.target.value as DealRole | "" })}
                    className={`${inputClass} col-span-2`}
                  >
                    <option value="">Part in the deal (optional)</option>
                    {DEAL_ROLES.map(r => (
                      <option key={r} value={r}>{capitalize(r)}</option>
                    ))}
                  </select>
                </div>
                {read && (
                  <p className="mt-1.5 flex flex-wrap items-baseline gap-1.5 text-neutral-400">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${STANCE_STYLES[read.stance]}`}>{read.stance}</span>
                    {read.caresAbout && <span>Cares about: {read.caresAbout}</span>}
                  </p>
                )}
                {!profile.name.trim() && picks.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {picks.map(c => (
                      <button
                        key={`${c.name}|${c.role}`}
                        type="button"
                        onClick={() => onChange(voice, { ...profile, name: c.name, role: c.role || profile.role })}
                        className="rounded bg-neutral-800 px-2 py-0.5 text-neutral-300 hover:bg-neutral-700"
                      >
                        {formatProfile(c)}
                      </button>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
