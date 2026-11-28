"use client";

import React, { useState, useEffect } from "react";
import { useMeeting } from "@/lib/context/MeetingContext";
import { useRouter } from "next/navigation";
import type { MeetingRecap } from "@/types/recap";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { DeleteMeetingDataButton } from "@/components/privacy/DeleteMeetingDataButton";
import { CoachingScoreCard } from "./CoachingScoreCard";
import { FinalTerms } from "./FinalTerms";
import { RecapIntel } from "./RecapIntel";
import { SkillReview } from "./SkillReview";
import { buildActionItemsIcs, type DatedItem } from "@/lib/recap/ics";
import Link from "next/link";
import type { FollowUp } from "@/types/followup";

export default function RecapPage() {
  const { meetingId, setup, fullTranscript, strategy, commitments, dealOutcome, clearMeetingData } = useMeeting();
  const router = useRouter();

  const [recap, setRecap] = useState<MeetingRecap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadingMessage, setLoadingMessage] = useState("Loading your meeting recap...");
  
  // Outcome Form State
  const [achievedGoal, setAchievedGoal] = useState<"Yes" | "Partially" | "No" | "">("");
  const [finalOutcome, setFinalOutcome] = useState("");
  const [whatToImprove, setWhatToImprove] = useState("");
  const [outcomeSubmitting, setOutcomeSubmitting] = useState(false);
  const [outcomeSubmitted, setOutcomeSubmitted] = useState(false);
  const [outcomeError, setOutcomeError] = useState<string | null>(null);
  const [allowTraining, setAllowTraining] = useState(false);

  const [copied, setCopied] = useState(false);
  // The action items as saved for tracking; ticking one here ticks it on the Follow-ups page.
  const [followUps, setFollowUps] = useState<FollowUp[]>([]);



  /** Generates the recap with Claude and saves it; also used to regenerate on purpose. */
  const generateRecap = async () => {
    const missing = missingForGeneration();
    if (missing) {
      setError(missing);
      return;
    }
    setLoadingMessage("Generating your meeting recap...");
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/recap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingId,
          setup,
          fullTranscript,
          strategy,
          commitments: commitments || [],
          dealSheet: dealOutcome?.dealSheet ?? [],
          concessions: dealOutcome?.concessions ?? [],
          people: dealOutcome?.people ?? [],
          // Local date, so "by Friday" resolves in the user's time zone.
          meetingDate: new Date().toLocaleDateString("en-CA"),
        })
      });

      if (!res.ok) {
        let backendMsg = "Failed to generate recap";
        try {
          const errData = await res.json();
          if (errData.error) backendMsg = errData.error;
        } catch {}
        throw new Error(backendMsg);
      }

      const data = await res.json();
      setRecap(data);
      setFollowUps(Array.isArray(data.followUps) ? data.followUps : []);
    } catch (err) {
      console.error(err);
      const errorMsg = err instanceof Error ? err.message : "An error occurred while generating the recap.";
      setError(errorMsg);
    } finally {
      setLoading(false);
    }
  };

  /** Why a recap can't be generated from what this browser holds, or null when it can. */
  const missingForGeneration = (): string | null => {
    if (!fullTranscript || fullTranscript.trim().length < 10) {
      return "No transcript found. Please record the meeting before generating a recap.";
    }
    if (!strategy) return "Missing meeting data (strategy). Cannot generate recap.";
    return null;
  };

  /** The recap saved on the server, or null when this meeting has none yet. */
  const loadSavedRecap = async (): Promise<MeetingRecap | null> => {
    const res = await fetch(`/api/recap?meetingId=${encodeURIComponent(meetingId ?? "")}`);
    if (res.status === 404) return null;
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Failed to load the saved recap");
    }
    return res.json();
  };

  useEffect(() => {

    if (!meetingId || !setup) {
      console.error('[Recap] No meetingId in context');
      router.push("/setup?error=missing_data");
      return;
    }

    // Show the saved recap when there is one, so a refresh doesn't pay for (and change) a new one.
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      let saved: MeetingRecap | null = null;
      try {
        saved = await loadSavedRecap();
      } catch (err) {
        console.error('[Recap] Could not load the saved recap; generating instead', err);
      }
      if (cancelled) return;
      if (saved) {
        setRecap(saved);
        setFollowUps(Array.isArray(saved.followUps) ? saved.followUps : []);
        setLoading(false);
        return;
      }

      const missing = missingForGeneration();
      if (missing) {
        console.error('[Recap]', missing);
        setError(missing);
        setLoading(false);
        return;
      }
      generateRecap();
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meetingId, setup, fullTranscript, strategy, commitments]);

  const handleCopyEmail = () => {
    if (!recap?.followUpEmail) return;
    navigator.clipboard.writeText(recap.followUpEmail);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    if (!recap) return;
    const content = `MEETING RECAP
================
Outcome: ${recap.outcome}

WHAT WORKED:
${recap.whatWorked}

WHAT TO IMPROVE:
${recap.whatToImprove}

ACTION ITEMS:
${recap.actionItems.map(a => `- ${a.task} [${a.owner}] ${a.deadline ? `(Due: ${a.deadline})` : ''}`).join("\n")}

OUR COMMITMENTS:
${recap.commitmentsUs.map(c => `- ${c.text}`).join("\n")}

THEIR COMMITMENTS:
${recap.commitmentsThem.map(c => `- ${c.text}`).join("\n")}

NEXT STEPS:
${recap.nextSteps.map(s => `- ${s}`).join("\n")}
`;
    const blob = new Blob([content], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `recap_${new Date().toISOString().split("T")[0]}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const datedItems: DatedItem[] = (recap?.actionItems ?? [])
    .filter(a => a.dueDate)
    .map(a => ({ task: a.task, owner: a.owner, dueDate: a.dueDate! }));

  const handleCalendarDownload = () => {
    if (datedItems.length === 0) return;
    const ics = buildActionItemsIcs(
      datedItems,
      `${setup?.meetingTopic ?? "Meeting"} with ${setup?.counterpartyCompany ?? "counterparty"}`,
      meetingId ?? "meeting"
    );
    const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `follow-ups_${new Date().toISOString().split("T")[0]}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const followUpFor = (task: string) => followUps.find(f => f.task === task.trim());

  const toggleFollowUp = async (item: FollowUp) => {
    const status = item.status === "done" ? "open" : "done";
    setFollowUps(prev => prev.map(f => (f.id === item.id ? { ...f, status } : f)));
    const res = await fetch("/api/followups", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ meetingId: item.meetingId, id: item.id, status }),
    }).catch(() => null);
    if (!res?.ok) setFollowUps(prev => prev.map(f => (f.id === item.id ? item : f)));
  };

  const handleOutcomeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!achievedGoal || !meetingId) return;

    setOutcomeSubmitting(true);
    setOutcomeError(null);
    try {
      const res = await fetch("/api/outcome", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meetingId, achievedGoal, finalOutcome, whatToImprove, setup, strategy, recap, allowTraining })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `The server answered ${res.status}.`);
      }
      setOutcomeSubmitted(true);
    } catch (err) {
      console.error(err);
      setOutcomeError(err instanceof Error ? err.message : "Could not save the outcome.");
    } finally {
      setOutcomeSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-screen items-start justify-center bg-neutral-950 text-white p-8 overflow-hidden">
        <div className="w-full max-w-6xl mx-auto space-y-8 animate-pulse">
          {/* Header Skeleton */}
          <div className="h-40 bg-neutral-900 rounded-xl w-full border border-neutral-800"></div>
          
          {/* Grid Skeleton */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <div className="space-y-6">
              <div className="h-48 bg-neutral-900 rounded-xl w-full border border-neutral-800"></div>
              <div className="h-48 bg-neutral-900 rounded-xl w-full border border-neutral-800"></div>
            </div>
            <div className="space-y-6">
              <div className="h-64 bg-neutral-900 rounded-xl w-full border border-neutral-800"></div>
              <div className="h-48 bg-neutral-900 rounded-xl w-full border border-neutral-800"></div>
            </div>
          </div>
          
          {/* Loading Indicator */}
          <div className="flex flex-col items-center gap-4 mt-8">
            <div className="w-10 h-10 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin"></div>
            <p className="text-xl font-medium text-indigo-400">{loadingMessage}</p>
          </div>
        </div>
      </div>
    );
  }

  if (error || !recap || !setup) {
    return (
      <div className="flex h-screen items-center justify-center bg-neutral-950 text-white">
        <div className="bg-red-950/50 border border-red-900 rounded-xl p-8 max-w-md w-full text-center">
          <h2 className="text-xl font-bold text-red-500 mb-4">Error</h2>
          <p className="text-red-200 mb-6">{error || "Something went wrong"}</p>
          <div className="flex gap-4 justify-center">
            <button 
              onClick={generateRecap}
              className="px-6 py-3 bg-red-600 hover:bg-red-700 text-white font-medium rounded transition-colors"
            >
              Retry
            </button>
            <button 
              onClick={() => { clearMeetingData(); router.push("/setup"); }}
              className="px-6 py-3 bg-neutral-800 hover:bg-neutral-700 text-white font-medium rounded transition-colors"
            >
              Start Over
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-neutral-950 text-white overflow-y-auto custom-scrollbar pb-24">
      {/* Header */}
      <header className="bg-neutral-900 border-b border-neutral-800 p-8 shadow-xl">
        <div className="max-w-6xl mx-auto">
          <div className="flex justify-between items-start mb-6">
            <div>
              <h1 className="text-3xl font-bold text-white mb-2">{setup.meetingTopic}</h1>
              <p className="text-neutral-400">with <strong className="text-white">{setup.counterpartyCompany}</strong> • {new Date().toLocaleDateString()}</p>
            </div>
            <div className="bg-indigo-900/30 border border-indigo-500/50 text-indigo-300 px-4 py-2 rounded-full font-semibold uppercase text-sm tracking-wider">
              Debrief Complete
            </div>
          </div>
          <div className="bg-neutral-950 border border-neutral-800 p-6 rounded-xl">
            <h3 className="text-sm font-bold text-neutral-500 uppercase tracking-wider mb-2">Executive Summary</h3>
            <p className="text-lg leading-relaxed text-neutral-200">{recap.outcome}</p>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto p-8 space-y-8">
        {recap.coachingScore && (
          <ErrorBoundary fallbackMessage="Failed to load the coaching score.">
            <CoachingScoreCard score={recap.coachingScore} />
          </ErrorBoundary>
        )}

        {recap.skillReview && recap.skillReview.length > 0 && (
          <ErrorBoundary fallbackMessage="Failed to load the skill review.">
            <SkillReview items={recap.skillReview} />
          </ErrorBoundary>
        )}

        {dealOutcome && (
          <ErrorBoundary fallbackMessage="Failed to load the final terms.">
            <FinalTerms deal={dealOutcome} />
          </ErrorBoundary>
        )}

        <ErrorBoundary fallbackMessage="Failed to load the negotiation intelligence.">
          <RecapIntel />
        </ErrorBoundary>
        
        {/* Grid: Commitments, Action Items, Key Moments */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          
          {/* Commitments */}
          <div className="space-y-6">
            <ErrorBoundary fallbackMessage="Failed to load our commitments.">
              <div className="border border-red-900/30 bg-red-950/10 rounded-xl p-5 shadow-lg">
                <h3 className="text-red-400 font-bold mb-4 uppercase tracking-wide text-sm flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-red-500"></span> Our Commitments
                </h3>
                {recap.commitmentsUs.length > 0 ? (
                  <ul className="space-y-3">
                    {recap.commitmentsUs.map((c, i) => (
                      <li key={i} className="text-red-100/80 text-sm bg-red-900/20 p-3 rounded">{c.text}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-neutral-600 text-sm italic">None recorded.</p>
                )}
              </div>
            </ErrorBoundary>

            <ErrorBoundary fallbackMessage="Failed to load their commitments.">
              <div className="border border-green-900/30 bg-green-950/10 rounded-xl p-5 shadow-lg">
                <h3 className="text-green-400 font-bold mb-4 uppercase tracking-wide text-sm flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-green-500"></span> Their Commitments
                </h3>
                {recap.commitmentsThem.length > 0 ? (
                  <ul className="space-y-3">
                    {recap.commitmentsThem.map((c, i) => (
                      <li key={i} className="text-green-100/80 text-sm bg-green-900/20 p-3 rounded">{c.text}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-neutral-600 text-sm italic">None recorded.</p>
                )}
              </div>
            </ErrorBoundary>
          </div>

          <div className="space-y-6">
            {/* Action Items */}
            <ErrorBoundary fallbackMessage="Failed to load action items.">
              <div className="border border-neutral-800 bg-neutral-900/50 rounded-xl p-5 shadow-lg">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <h3 className="text-neutral-300 font-bold uppercase tracking-wide text-sm">Action Items</h3>
                  <div className="flex flex-wrap items-center gap-2">
                    {followUps.length > 0 && (
                      <Link href="/followups" className="text-xs px-3 py-1 rounded bg-neutral-800 text-neutral-200 hover:bg-neutral-700">
                        Track in Follow-ups
                      </Link>
                    )}
                    {datedItems.length > 0 && (
                      <button
                        type="button"
                        onClick={handleCalendarDownload}
                        className="text-xs px-3 py-1 rounded bg-neutral-800 text-neutral-200 hover:bg-neutral-700"
                      >
                        Add {datedItems.length} to calendar
                      </button>
                    )}
                  </div>
                </div>
                {recap.actionItems.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead>
                        <tr className="text-neutral-500 border-b border-neutral-800">
                          {followUps.length > 0 && <th className="pb-2 pr-2 font-medium"><span className="sr-only">Done</span></th>}
                          <th className="pb-2 font-medium">Task</th>
                          <th className="pb-2 font-medium">Owner</th>
                          <th className="pb-2 font-medium">Deadline</th>
                        </tr>
                      </thead>
                      <tbody>
                        {recap.actionItems.map((ai, i) => {
                          const tracked = followUpFor(ai.task);
                          const done = tracked?.status === "done";
                          return (
                          <tr key={i} className="border-b border-neutral-800/50 last:border-0">
                            {followUps.length > 0 && (
                              <td className="py-3 pr-2 align-top">
                                {tracked && (
                                  <input
                                    type="checkbox"
                                    checked={done}
                                    onChange={() => toggleFollowUp(tracked)}
                                    aria-label={`Done: ${ai.task}`}
                                    className="mt-0.5 h-4 w-4 accent-indigo-500"
                                  />
                                )}
                              </td>
                            )}
                            <td className={`py-3 pr-4 ${done ? "text-neutral-500 line-through" : "text-neutral-200"}`}>{ai.task}</td>
                            <td className="py-3 pr-4 text-indigo-300">{ai.owner}</td>
                            <td className="py-3 text-neutral-400">{ai.deadline || "TBD"}</td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-neutral-600 text-sm italic">No action items captured.</p>
                )}
              </div>
            </ErrorBoundary>

            {/* Key Moments */}
            <ErrorBoundary fallbackMessage="Failed to load key moments.">
              <div className="border border-neutral-800 bg-neutral-900/50 rounded-xl p-5 shadow-lg">
                <h3 className="text-neutral-300 font-bold mb-4 uppercase tracking-wide text-sm">Key Moments</h3>
                <ol className="list-decimal list-inside space-y-2">
                  {recap.keyMoments.map((km, i) => (
                    <li key={i} className="text-neutral-300 text-sm leading-relaxed">{km}</li>
                  ))}
                </ol>
              </div>
            </ErrorBoundary>
          </div>
        </div>

        {/* Full Width: Strategy Reflection */}
        <ErrorBoundary fallbackMessage="Failed to load strategy reflection.">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          <div className="border border-emerald-900/30 bg-emerald-950/10 rounded-xl p-6">
            <h3 className="text-emerald-400 font-bold mb-3 uppercase tracking-wide text-sm flex items-center gap-2">
              <span className="text-xl">✓</span> What Worked
            </h3>
            <p className="text-emerald-100/80 leading-relaxed text-sm whitespace-pre-wrap">{recap.whatWorked}</p>
          </div>
          
          <div className="border border-amber-900/30 bg-amber-950/10 rounded-xl p-6">
            <h3 className="text-amber-400 font-bold mb-3 uppercase tracking-wide text-sm flex items-center gap-2">
              <span className="text-xl">⚠</span> What To Improve
            </h3>
            <p className="text-amber-100/80 leading-relaxed text-sm whitespace-pre-wrap">{recap.whatToImprove}</p>
          </div>
        </div>

        {/* Recommended Next Actions */}
        <div className="border-2 border-indigo-500 bg-indigo-950/20 rounded-xl p-6 shadow-[0_0_20px_rgba(99,102,241,0.1)]">
          <h3 className="text-indigo-400 font-bold mb-4 uppercase tracking-wide text-sm">Recommended Next Actions</h3>
          <ul className="space-y-3">
            {recap.nextSteps.map((step, i) => (
              <li key={i} className="flex gap-3 items-start">
                <span className="text-indigo-500 shrink-0 mt-0.5">↳</span>
                <span className="text-indigo-100">{step}</span>
              </li>
            ))}
          </ul>
        </div>
        </ErrorBoundary>

        {/* Follow-up Email */}
        <ErrorBoundary fallbackMessage="Failed to load email draft.">
          <div className="border border-neutral-800 bg-neutral-900 rounded-xl overflow-hidden">
            <div className="flex justify-between items-center p-4 bg-neutral-950 border-b border-neutral-800">
              <h3 className="text-neutral-300 font-bold uppercase tracking-wide text-sm">Follow-up Email Draft</h3>
              <div className="flex gap-2">
                <button onClick={handleCopyEmail} className="px-3 py-1.5 text-xs font-bold rounded bg-neutral-800 hover:bg-neutral-700 text-white transition-colors">
                  {copied ? "Copied ✓" : "Copy to clipboard"}
                </button>
                <button onClick={handleDownload} className="px-3 py-1.5 text-xs font-bold rounded bg-indigo-600 hover:bg-indigo-500 text-white transition-colors">
                  Download .txt
                </button>
              </div>
            </div>
            <div className="p-6 bg-neutral-900 font-mono text-sm text-neutral-300 whitespace-pre-wrap leading-relaxed">
              {recap.followUpEmail}
            </div>
          </div>
        </ErrorBoundary>

        <hr className="border-neutral-800 my-12" />

        {/* Outcome Tracker */}
        <div className="border border-blue-900/30 bg-blue-950/10 rounded-xl p-8 max-w-3xl mx-auto shadow-2xl relative">
          <div className="absolute top-4 right-4 group">
            <div className="w-5 h-5 rounded-full border border-blue-500 text-blue-500 flex items-center justify-center text-xs font-bold cursor-help">?</div>
            <div className="absolute bottom-full right-0 mb-2 w-64 bg-neutral-800 border border-neutral-700 text-xs text-neutral-300 p-3 rounded-lg shadow-xl opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-10">
              This data is how the product gets smarter over time — each outcome you track improves future strategy recommendations.
            </div>
          </div>

          <h2 className="text-2xl font-bold text-white mb-2">Help your copilot learn</h2>
          <p className="text-blue-400 mb-8 font-medium">Takes 60 seconds</p>

          {outcomeSubmitted ? (
            <div className="bg-blue-900/20 text-blue-300 p-6 rounded-lg text-center font-medium border border-blue-800/50">
              Thank you! Your outcome has been saved{allowTraining ? " and will help improve future recommendations" : ""}.
            </div>
          ) : (
            <form onSubmit={handleOutcomeSubmit} className="space-y-6">
              <div>
                <label className="block text-sm font-semibold text-neutral-300 mb-3">Did you achieve your primary goal?</label>
                <div className="flex gap-4">
                  {["Yes", "Partially", "No"].map(opt => (
                    <label key={opt} className={`flex-1 flex items-center justify-center py-3 border rounded-lg cursor-pointer transition-colors ${achievedGoal === opt ? "bg-blue-600 border-blue-500 text-white font-bold" : "bg-neutral-900 border-neutral-700 text-neutral-400 hover:bg-neutral-800"}`}>
                      <input type="radio" name="achieved" value={opt} checked={achievedGoal === opt} onChange={e => setAchievedGoal(e.target.value as "Yes" | "Partially" | "No")} className="hidden" />
                      {opt}
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-neutral-300 mb-1">Final agreed outcome <span className="text-neutral-500 font-normal">(optional)</span></label>
                <textarea 
                  value={finalOutcome} 
                  onChange={e => setFinalOutcome(e.target.value)} 
                  className="w-full bg-neutral-900 border border-neutral-800 rounded-lg p-3 text-sm text-neutral-200 focus:outline-none focus:border-blue-500 min-h-[80px]"
                  placeholder="e.g., Closed at $4k/mo for 12 months, waived implementation fee..."
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-neutral-300 mb-1">What would you do differently? <span className="text-neutral-500 font-normal">(optional)</span></label>
                <textarea 
                  value={whatToImprove} 
                  onChange={e => setWhatToImprove(e.target.value)} 
                  className="w-full bg-neutral-900 border border-neutral-800 rounded-lg p-3 text-sm text-neutral-200 focus:outline-none focus:border-blue-500 min-h-[80px]"
                  placeholder="e.g., Should have brought up the SLA earlier in the call..."
                />
              </div>

              <label className="flex items-start gap-2 text-sm text-neutral-300 cursor-pointer">
                <input type="checkbox" checked={allowTraining} onChange={e => setAllowTraining(e.target.checked)} className="mt-0.5 accent-blue-500" />
                <span>
                  Use this outcome to improve future recommendations. It includes your setup, strategy and recap.{" "}
                  <span className="text-neutral-500">
                    Optional. Either way the outcome is kept with this meeting and shown in later meetings with the same company;
                    this box only decides whether it is also used to improve recommendations.
                  </span>
                </span>
              </label>

              {outcomeError && (
                <p role="alert" className="text-sm text-red-400">
                  The outcome was not saved: {outcomeError} Try again.
                </p>
              )}

              <div className="flex justify-end pt-2">
                <button type="submit" disabled={!achievedGoal || outcomeSubmitting} className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold py-3 px-8 rounded-lg transition-colors">
                  {outcomeSubmitting ? "Saving..." : "Save Outcome"}
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Global Bottom Actions */}
        <div className="flex justify-center gap-4 pt-12">
          <button onClick={handleDownload} className="px-6 py-3 bg-neutral-800 hover:bg-neutral-700 text-white rounded-xl font-bold transition-colors">
            Download Full Recap
          </button>
          {/* Reruns Claude on the transcript; ticked-off follow-ups stay ticked. */}
          <button
            onClick={generateRecap}
            disabled={missingForGeneration() !== null}
            title={missingForGeneration() ?? "Generate this recap again from the transcript"}
            className="px-6 py-3 bg-neutral-800 hover:bg-neutral-700 disabled:opacity-50 text-white rounded-xl font-bold transition-colors"
          >
            Regenerate recap
          </button>
          <button onClick={() => { clearMeetingData(); router.push("/setup"); }} className="px-6 py-3 bg-neutral-200 hover:bg-white text-black rounded-xl font-bold transition-colors shadow-[0_0_15px_rgba(255,255,255,0.3)]">
            Start New Meeting
          </button>
        </div>
        
        <hr className="border-neutral-800 my-12" />
        
        {/* Danger Zone */}
        <div className="border border-red-900/30 bg-red-950/10 rounded-xl p-8 max-w-3xl mx-auto shadow-lg text-center">
          <h2 className="text-xl font-bold text-red-500 mb-2">Danger Zone</h2>
          <p className="text-red-300/80 mb-6 text-sm">
            This system stores research about real people and companies to improve future recommendations. 
            If you wish to remove all data collected and generated during this meeting (including embeddings, outcomes and the consent log), you can permanently delete it here.
          </p>
          {meetingId && (
            <DeleteMeetingDataButton
              meetingId={meetingId}
              onDeleted={() => {
                // A full page load, so this page's "no meeting" redirect can't run in between.
                clearMeetingData();
                window.location.replace("/setup");
              }}
            />
          )}
        </div>

      </main>
    </div>
  );
}
