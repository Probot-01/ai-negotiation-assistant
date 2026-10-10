"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMeeting } from "@/lib/context/MeetingContext";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { DIFFICULTY_LABELS } from "@/lib/prompts/rehearsal";
import {
  REHEARSAL_DIFFICULTIES,
  type RehearsalDifficulty,
  type RehearsalFeedback,
  type RehearsalMessage,
} from "@/types/rehearsal";
import { RehearsalFeedbackView } from "./RehearsalFeedbackView";

const DIFFICULTY_HINTS: Record<RehearsalDifficulty, string> = {
  cooperative: "Open to a deal, rewards good questions.",
  realistic: "Guarded, trades concessions, pushes back.",
  tough: "Aggressive anchors, pressure tactics, slow to move.",
};

interface SavedRehearsal {
  difficulty: RehearsalDifficulty;
  messages: RehearsalMessage[];
  feedback: RehearsalFeedback | null;
}

function storageKey(meetingId: string) {
  return `rehearsal:${meetingId}`;
}

function loadSaved(meetingId: string): SavedRehearsal | null {
  try {
    const raw = localStorage.getItem(storageKey(meetingId));
    return raw ? (JSON.parse(raw) as SavedRehearsal) : null;
  } catch {
    return null;
  }
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}

function RehearsalRoom() {
  const { meetingId, setup, research, strategy } = useMeeting();
  const router = useRouter();

  const [difficulty, setDifficulty] = useState<RehearsalDifficulty>("realistic");
  const [messages, setMessages] = useState<RehearsalMessage[]>([]);
  const [feedback, setFeedback] = useState<RehearsalFeedback | null>(null);
  const [draft, setDraft] = useState("");
  const [waiting, setWaiting] = useState<"reply" | "feedback" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!meetingId || !setup) {
      router.push("/setup?error=missing_data");
      return;
    }
    const saved = loadSaved(meetingId);
    if (saved) {
      setDifficulty(saved.difficulty);
      setMessages(saved.messages);
      setFeedback(saved.feedback);
    }
    setLoaded(true);
  }, [meetingId, setup, router]);

  useEffect(() => {
    if (!loaded || !meetingId) return;
    try {
      localStorage.setItem(storageKey(meetingId), JSON.stringify({ difficulty, messages, feedback }));
    } catch {
      // Storage full or blocked: the rehearsal still works, it just won't survive a refresh.
    }
  }, [loaded, meetingId, difficulty, messages, feedback]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, waiting]);

  if (!meetingId || !setup || !loaded) return null;

  const started = messages.length > 0;
  const userTurns = messages.filter((m) => m.role === "user").length;
  const lastIsUser = messages[messages.length - 1]?.role === "user";
  const them = setup.counterpartyContact?.trim() || setup.counterpartyCompany;

  const requestReply = async (history: RehearsalMessage[]) => {
    setWaiting("reply");
    setError(null);
    try {
      const { reply } = await postJson<{ reply: string }>("/api/rehearsal/reply", {
        meetingId,
        setup,
        strategy,
        research,
        difficulty,
        messages: history,
      });
      setMessages([...history, { role: "counterparty", content: reply }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setWaiting(null);
    }
  };

  const send = () => {
    const content = draft.trim();
    if (!content || waiting || feedback) return;
    const history = [...messages, { role: "user" as const, content }];
    setMessages(history);
    setDraft("");
    void requestReply(history);
  };

  const getFeedback = async () => {
    setWaiting("feedback");
    setError(null);
    try {
      const { feedback: result } = await postJson<{ feedback: RehearsalFeedback }>(
        "/api/rehearsal/feedback",
        { meetingId, setup, strategy, research, difficulty, messages }
      );
      setFeedback(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setWaiting(null);
    }
  };

  const startOver = () => {
    if (started && !feedback && !window.confirm("Discard this rehearsal and start over?")) return;
    setMessages([]);
    setFeedback(null);
    setError(null);
    setDraft("");
  };

  return (
    <div className="flex flex-col lg:flex-row h-screen bg-neutral-950 text-neutral-200 overflow-hidden">
      {/* Left: the user's plan, for reference while practising */}
      <aside className="lg:w-80 shrink-0 border-b lg:border-b-0 lg:border-r border-neutral-800 p-5 overflow-y-auto max-h-[35vh] lg:max-h-none">
        <Link href="/meeting" className="text-xs text-neutral-500 hover:text-neutral-300">
          ← Back to meeting prep
        </Link>
        <h1 className="text-xl font-bold text-white mt-3">Rehearsal</h1>
        <p className="text-sm text-neutral-400 mt-1">
          Practise against an AI playing {them} ({setup.counterpartyRole}, {setup.counterpartyCompany}). It
          doesn&apos;t know your walk-away point.
        </p>

        <div className="mt-5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-500 mb-2">Difficulty</h2>
          <div className="grid grid-cols-3 lg:grid-cols-1 gap-2">
            {REHEARSAL_DIFFICULTIES.map((d) => (
              <button
                key={d}
                onClick={() => setDifficulty(d)}
                disabled={started}
                className={`text-left p-2.5 rounded-lg border text-sm transition-colors disabled:cursor-not-allowed ${
                  difficulty === d
                    ? "border-indigo-500 bg-indigo-500/10 text-white"
                    : "border-neutral-800 text-neutral-400 hover:border-neutral-600 disabled:opacity-40"
                }`}
              >
                <div className="font-semibold">{DIFFICULTY_LABELS[d]}</div>
                <div className="text-xs text-neutral-500 hidden lg:block">{DIFFICULTY_HINTS[d]}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6 space-y-3 text-sm">
          <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-500">Your plan</h2>
          <div>
            <div className="text-xs text-indigo-400 font-semibold">Goal</div>
            <p>{setup.userGoal}</p>
          </div>
          <div>
            <div className="text-xs text-amber-400 font-semibold">Walk away if</div>
            <p>{setup.walkAwayCondition}</p>
          </div>
          <div>
            <div className="text-xs text-neutral-400 font-semibold">Priorities</div>
            <ol className="list-decimal list-inside">
              {setup.priorities.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ol>
          </div>
          {!strategy && (
            <p className="text-xs text-neutral-500 border border-neutral-800 rounded p-2">
              Your strategy brief hasn&apos;t been generated yet, so the counterparty only knows the
              basics. Open meeting prep first for a more realistic run.
            </p>
          )}
        </div>
      </aside>

      {/* Right: the conversation */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0">
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-5 space-y-4">
          {!started && (
            <div className="max-w-xl mx-auto mt-10 text-center">
              <p className="text-neutral-400">
                Type your opening line below, or let {them} open the meeting.
              </p>
              <button
                onClick={() => void requestReply([])}
                disabled={waiting !== null}
                className="mt-4 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold"
              >
                Let them open
              </button>
            </div>
          )}

          {messages.map((m, i) => (
            <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                  m.role === "user" ? "bg-indigo-600 text-white" : "bg-neutral-900 border border-neutral-800"
                }`}
              >
                <div className="text-[10px] uppercase tracking-wider opacity-60 mb-0.5">
                  {i + 1} · {m.role === "user" ? "You" : them}
                </div>
                {m.content}
              </div>
            </div>
          ))}

          {waiting === "reply" && (
            <div className="text-sm text-neutral-500 animate-pulse">{them} is thinking…</div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-950/30 border border-red-900 text-sm text-red-300 flex items-center justify-between gap-3">
              <span>{error}</span>
              {lastIsUser && waiting === null && !feedback && (
                <button onClick={() => void requestReply(messages)} className="underline shrink-0">
                  Retry
                </button>
              )}
            </div>
          )}

          {feedback && <RehearsalFeedbackView feedback={feedback} onPracticeAgain={startOver} />}
        </div>

        {!feedback && (
          <div className="border-t border-neutral-800 p-4">
            <div className="flex gap-2">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder={`Say something to ${them}…`}
                rows={2}
                maxLength={4000}
                disabled={waiting !== null}
                className="flex-1 resize-none rounded-lg bg-neutral-900 border border-neutral-800 focus:border-indigo-500 outline-none p-3 text-sm disabled:opacity-50"
              />
              <button
                onClick={send}
                disabled={!draft.trim() || waiting !== null}
                className="px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-sm font-semibold"
              >
                Send
              </button>
            </div>
            <div className="flex justify-between items-center mt-3 text-xs">
              <button onClick={startOver} disabled={!started || waiting !== null} className="text-neutral-500 hover:text-neutral-300 disabled:opacity-40">
                Start over
              </button>
              <button
                onClick={() => void getFeedback()}
                disabled={userTurns < 2 || waiting !== null}
                title={userTurns < 2 ? "Take at least two turns first" : undefined}
                className="px-3 py-1.5 rounded-lg border border-emerald-700 text-emerald-300 hover:bg-emerald-900/30 disabled:opacity-40"
              >
                {waiting === "feedback" ? "Reviewing your run…" : "End and get feedback"}
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default function RehearsalPage() {
  return (
    <ErrorBoundary fallbackMessage="Rehearsal crashed. Refresh to pick up where you left off.">
      <RehearsalRoom />
    </ErrorBoundary>
  );
}
