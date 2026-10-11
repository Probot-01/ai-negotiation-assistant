"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMeeting } from "@/lib/context/MeetingContext";

/** Screens that manage their own full-height layout (live meeting, rehearsal) or stand alone (login). */
const HIDDEN_ON = ["/meeting", "/rehearsal", "/login"];

export default function SiteHeader() {
  const pathname = usePathname();
  const { meetingId, setup } = useMeeting();

  if (HIDDEN_ON.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;

  const links = [
    { href: "/setup", label: "New meeting" },
    // Both need a prepared meeting; without one they bounce back to setup.
    ...(meetingId && setup
      ? [
          { href: "/meeting", label: "Current meeting" },
          { href: "/rehearsal", label: "Rehearse" },
        ]
      : []),
    { href: "/followups", label: "Follow-ups" },
    { href: "/privacy", label: "Privacy" },
  ];

  return (
    <header className="border-b border-neutral-800/80 bg-neutral-950/80 backdrop-blur sticky top-0 z-40">
      <nav aria-label="Main" className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
        <Link href="/" className="font-semibold tracking-tight text-white hover:text-indigo-300">
          Negotiation Copilot
        </Link>
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          {links.map((l) => {
            const active = pathname === l.href;
            return (
              <li key={l.href}>
                <Link
                  href={l.href}
                  aria-current={active ? "page" : undefined}
                  className={`rounded px-1 py-0.5 ${active ? "text-white underline underline-offset-4" : "text-neutral-400 hover:text-white"}`}
                >
                  {l.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </header>
  );
}
