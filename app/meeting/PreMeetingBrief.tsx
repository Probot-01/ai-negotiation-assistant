"use client";

import React, { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { isErrorBrief, useMeeting } from "@/lib/context/MeetingContext";
import type { ResearchSource, ResearchSummary } from "@/types/research";
import type { StrategyBrief } from "@/types/strategy";
import { CheatSheet, CitedText, KeyFindings } from "./BriefParts";
import { NegotiationPlan } from "./NegotiationPlan";
import CounterpartyHistoryPanel from "@/components/counterparty/CounterpartyHistoryPanel";

type StreamStage = "idle" | "researching" | "research_complete" | "strategizing" | "complete" | "error";

/** The message inside the orchestrator's "[ERROR: ...]" placeholder brief. */
function errorBriefMessage(strategy: StrategyBrief): string {
  const match = /\[ERROR:\s*([\s\S]*?)\]\s*$/.exec(strategy.situationAnalysis ?? "");
  return match?.[1]?.trim() || "The strategy brief could not be generated.";
}

/** A readable reason for a failed request, from the server's JSON error when it sent one. */
async function describeHttpError(res: Response): Promise<string> {
  const body = await res.json().catch(() => null) as { error?: unknown } | null;
  const detail = typeof body?.error === "string" ? body.error : null;
  if (res.status === 402 && detail) return detail;
  return detail ? `The server rejected the request (${res.status}): ${detail}` : `The server returned an error (${res.status}). Please try again.`;
}

export function PreMeetingBrief() {
  const { meetingId, setup, research: contextResearch, strategy: contextStrategy, setAnalysisData, getBriefRun, setBriefRun } = useMeeting();
  
  const [stage, setStage] = useState<StreamStage>("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  
  const [localResearch, setLocalResearch] = useState<ResearchSummary | null>(null);
  const [localStrategy, setLocalStrategy] = useState<StrategyBrief | null>(null);

  /** The in-flight request, aborted when this page unmounts. */
  const abortRef = useRef<AbortController | null>(null);

  /**
   * Runs the pipeline. With `research` from an earlier run only the strategy step
   * is redone (no new web searches); otherwise everything runs from scratch.
   */
  const startStream = async (research?: ResearchSummary | null) => {
    if (!meetingId || !setup) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBriefRun(meetingId, { status: "running" });

    setStage(research ? "strategizing" : "researching");
    setErrorMsg(null);
    setLocalResearch(research ?? null);
    setLocalStrategy(null);

    const fail = (message: string) => {
      setBriefRun(meetingId, { status: "failed", error: message });
      setStage("error");
      setErrorMsg(message);
    };

    // Only a "complete" or "error" event ends a run; a stream that stops without one failed.
    let finished = false;

    const handleStageUpdate = (payload: { stage: string, message?: string, data?: unknown }) => {
      switch (payload.stage) {
        case "researching":
          setStage("researching");
          break;
        case "research_complete":
          setStage("research_complete");
          if (payload.data) {
            setLocalResearch(payload.data as ResearchSummary);
          }
          break;
        case "strategizing":
          setStage("strategizing");
          break;
        case "complete": {
          finished = true;
          if (!payload.data) {
            fail("The server finished without returning a brief. Please try again.");
            break;
          }
          const { research: doneResearch, strategy } = payload.data as { research: ResearchSummary; strategy: StrategyBrief };
          setLocalResearch(doneResearch);
          // The context drops an error brief, but keeps the research for a strategy-only retry.
          setAnalysisData(doneResearch, strategy);
          if (isErrorBrief(strategy)) {
            fail(errorBriefMessage(strategy));
          } else {
            setBriefRun(meetingId, { status: "done" });
            setLocalStrategy(strategy);
            setStage("complete");
          }
          break;
        }
        case "error":
          finished = true;
          fail(payload.message || "An unknown error occurred.");
          break;
      }
    };

    try {
      const res = await fetch("/api/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(research ? { meetingId, setup, research } : { meetingId, setup }),
        signal: controller.signal,
      });

      if (!res.ok) throw new Error(await describeHttpError(res));
      if (!res.body) throw new Error("The server sent an empty response. Please try again.");

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      
      let done = false;
      let buffer = "";

      while (!done) {
        const { value, done: readerDone } = await reader.read();
        done = readerDone;
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n\n");
          buffer = lines.pop() || ""; 
          
          for (const line of lines) {
            if (line.startsWith("data: ")) {
              const payloadStr = line.substring(6);
              try {
                const payload = JSON.parse(payloadStr);
                handleStageUpdate(payload);
              } catch (e) {
                console.error("Failed to parse SSE payload", e);
              }
            }
          }
        }
      }

      if (!finished) {
        fail("The connection to the server closed before the brief was finished. Please retry.");
      }
    } catch (err) {
      // Leaving the page aborts the request on purpose; the unmount cleanup records it.
      if (controller.signal.aborted) return;
      if (err instanceof TypeError) {
        fail("Couldn't reach the server. Check your connection and retry.");
      } else {
        fail(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  /**
   * Research worth reusing on a retry. When web search found nothing, a retry
   * should search again, so empty research counts as none.
   */
  const reusableResearch = (research: ResearchSummary | null) =>
    research && research.sources.length > 0 ? research : null;

  /** Retry reuses research we already have, so only the strategy step runs again. */
  const retry = () => {
    void startStream(reusableResearch(localResearch ?? contextResearch));
  };

  useEffect(() => {
    if (contextResearch && contextStrategy) {
      setStage("complete");
      setLocalResearch(contextResearch);
      setLocalStrategy(contextStrategy);
      return;
    }
    if (!setup || !meetingId) return;

    const run = getBriefRun(meetingId);
    if (!run || run.status === "aborted") {
      // First visit, or the last run was cut off by leaving the page: start cleanly,
      // keeping research that already finished.
      void startStream(reusableResearch(contextResearch));
    } else if (run.status === "failed") {
      setLocalResearch(contextResearch);
      setStage("error");
      setErrorMsg(run.error ?? "The brief could not be generated.");
    }
    // "running" means this page already started it; "done" is handled above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextResearch, contextStrategy, setup, meetingId]);

  // Leaving the page cancels the request so the server stops working on it.
  useEffect(() => {
    return () => {
      const controller = abortRef.current;
      if (!controller) return;
      controller.abort();
      abortRef.current = null;
      if (meetingId && getBriefRun(meetingId)?.status === "running") {
        setBriefRun(meetingId, { status: "aborted" });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meetingId]);

  const renderSourceCard = (src: ResearchSource) => {
    try {
      const domain = new URL(src.url).hostname.replace('www.', '');
      return (
        <a key={src.id} href={src.url} target="_blank" rel="noreferrer" className="block p-3 bg-neutral-900 border border-neutral-800 rounded-lg hover:border-indigo-500/50 transition-colors">
          <div className="flex justify-between items-start gap-2 mb-1">
            <h4 className="text-sm font-semibold text-white line-clamp-1">{src.title}<span className="sr-only"> (opens in a new tab)</span></h4>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-400 whitespace-nowrap uppercase tracking-wider">{src.sourceType}</span>
          </div>
          <div className="text-xs text-neutral-500 mb-2 font-mono">{domain}</div>
          <p className="text-xs text-neutral-400 line-clamp-2">{src.snippet}</p>
        </a>
      );
    } catch { return null; }
  };

  const renderSection = (title: string, content: React.ReactNode) => (
    <details open className="group border border-neutral-800 rounded-lg bg-neutral-900/50 overflow-hidden mb-4">
      <summary className="cursor-pointer p-4 font-semibold text-white bg-neutral-900 select-none flex justify-between items-center border-l-4 border-l-indigo-500">
        {title}
        <span className="text-neutral-500 group-open:rotate-180 transition-transform" aria-hidden="true">▼</span>
      </summary>
      <div className="p-4 text-sm text-neutral-300 space-y-3">
        {content}
      </div>
    </details>
  );

  if (!setup) return <div className="p-8 text-neutral-500">No meeting context found. <Link href="/setup" className="underline">Set up a meeting</Link>.</div>;

  return (
    <div className="flex flex-col h-full bg-neutral-950 border-r border-neutral-800 overflow-y-auto overflow-x-hidden p-6 custom-scrollbar">
      
      <div className="mb-8">
        <Link href="/" className="inline-block mb-3 text-xs text-neutral-500 hover:text-neutral-300">← Home</Link>
        <h2 className="text-2xl font-bold text-white mb-2">Pre-Meeting Brief</h2>
        <p className="text-sm text-neutral-400">
          Synthesizing background research and generating tactical approach.
        </p>
        <Link href="/rehearsal" className="inline-block mt-3 px-3 py-1.5 rounded-lg border border-indigo-700 text-indigo-300 hover:bg-indigo-900/30 text-sm">
          Rehearse this negotiation →
        </Link>
      </div>

      <CounterpartyHistoryPanel company={setup.counterpartyCompany} meetingId={meetingId} />

      {stage === "error" && (
        <div role="alert" className="mb-6 p-4 rounded-lg bg-red-950/30 border border-red-900 text-red-200">
          <h3 className="font-semibold mb-1">Analysis Failed</h3>
          <p className="text-sm text-red-400 mb-3">{errorMsg}</p>
          <button onClick={retry} className="px-4 py-2 bg-red-900/50 hover:bg-red-900/80 rounded text-sm transition-colors">
            Retry Generation
          </button>
        </div>
      )}

      {(stage === "researching" || stage === "idle") && (
        <div role="status" aria-live="polite" className="flex flex-col gap-6 animate-pulse mt-8">
          <div className="flex flex-col gap-2">
            <div className="h-4 bg-neutral-800 rounded w-1/3"></div>
            <div className="h-10 bg-neutral-800 rounded w-full"></div>
            <div className="h-10 bg-neutral-800 rounded w-full"></div>
            <div className="h-10 bg-neutral-800 rounded w-2/3"></div>
          </div>
          <div className="flex items-center gap-4 py-4">
            <div className="h-6 w-6 rounded-full border-2 border-indigo-500 border-t-transparent animate-spin" />
            <p className="text-indigo-400 font-medium">Investigating {setup?.counterpartyCompany}...</p>
          </div>
        </div>
      )}

      {localResearch && (
        <div className="mb-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
          <h3 className="text-sm font-bold text-neutral-500 uppercase tracking-wider mb-4 flex items-center gap-2">
            Intelligence Gathered
            {stage === "research_complete" && <span className="h-2 w-2 rounded-full bg-green-500 animate-pulse" />}
          </h3>
          <div className="grid grid-cols-1 gap-3">
            {localResearch.sources.map(renderSourceCard)}
          </div>
        </div>
      )}

      {(stage === "research_complete" || stage === "strategizing") && (
        <div role="status" aria-live="polite" className="flex flex-col gap-4 mt-8 pt-8 border-t border-neutral-800/50 animate-pulse">
          <div className="flex items-center gap-3 mb-4">
            <div className="h-6 w-6 rounded-full border-2 border-rose-500 border-t-transparent animate-spin" />
            <p className="text-rose-400 text-sm font-medium">Building your strategy...</p>
          </div>
          <div className="h-12 bg-neutral-800/50 border-l-4 border-l-neutral-700 rounded-r w-full"></div>
          <div className="h-12 bg-neutral-800/50 border-l-4 border-l-neutral-700 rounded-r w-full"></div>
          <div className="h-12 bg-neutral-800/50 border-l-4 border-l-neutral-700 rounded-r w-3/4"></div>
        </div>
      )}

      {localStrategy && (
        <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 pb-10">
          <CheatSheet setup={setup} strategy={localStrategy} />

          <h3 className="text-sm font-bold text-neutral-500 uppercase tracking-wider mb-4 mt-8">Strategic Playbook</h3>
          
          {renderSection("Situation Analysis", <p className="leading-relaxed whitespace-pre-line"><CitedText text={localStrategy.situationAnalysis} research={localResearch} /></p>)}
          
          {renderSection("Their Likely Position", <p className="leading-relaxed"><CitedText text={localStrategy.theirLikelyPosition} research={localResearch} /></p>)}
          
          {renderSection("Leverage & Constraints", (
            <div className="grid grid-cols-1 gap-4">
              <div>
                <h4 className="text-indigo-400 text-xs font-bold uppercase mb-2">Our Leverage</h4>
                <ul className="space-y-2">
                  {localStrategy.ourLeveragePoints.map((pt, i) => (
                    <li key={i} className="flex gap-2"><span className="text-indigo-500">•</span> <span><CitedText text={pt} research={localResearch} /></span></li>
                  ))}
                </ul>
              </div>
              <div>
                <h4 className="text-rose-400 text-xs font-bold uppercase mb-2">Their Constraints</h4>
                <ul className="space-y-2">
                  {localStrategy.theirConstraints.map((pt, i) => (
                    <li key={i} className="flex gap-2"><span className="text-rose-500">•</span> <span><CitedText text={pt} research={localResearch} /></span></li>
                  ))}
                </ul>
              </div>
            </div>
          ))}

          {renderSection("Recommended Approach", (
            <div className="bg-indigo-950/30 p-4 rounded text-indigo-100 leading-relaxed border border-indigo-900/50">
              <CitedText text={localStrategy.recommendedStrategy} research={localResearch} />
            </div>
          ))}

          {localStrategy.plan && renderSection("Negotiation Plan", <NegotiationPlan plan={localStrategy.plan} research={localResearch} />)}

          {renderSection("Tactical Questions", (
            <ul className="space-y-3">
              {(localStrategy.suggestedQuestions || [])
                .filter(q => q && q !== '?' && q.length > 3)
                .map((q, i) => (
                <li key={i} className="flex gap-3 bg-neutral-950 p-3 rounded border border-neutral-800">
                  <span className="text-neutral-500 font-mono text-xs">{i+1}.</span>
                  <span><CitedText text={q} research={localResearch} /></span>
                </li>
              ))}
            </ul>
          ))}

          {renderSection("Red Flags to Watch", (
            <ul className="space-y-2">
              {localStrategy.redFlags.map((flag, i) => (
                <li key={i} className="flex items-start gap-2 text-rose-200">
                  <span className="mt-1">⚠️</span> <span><CitedText text={flag} research={localResearch} /></span>
                </li>
              ))}
            </ul>
          ))}

          {renderSection("BATNA Reminder", (
            <div className="p-4 bg-amber-950/20 border border-amber-900/50 text-amber-200 rounded">
              <strong>Walk Away If:</strong> {setup?.walkAwayCondition?.trim() || "Not set. Add one in setup so the live coach can warn you."}
              <hr className="my-2 border-amber-900/50" />
              <CitedText text={localStrategy.batnaReminder} research={localResearch} />
            </div>
          ))}

          {localResearch && renderSection("Key Findings & Sources", <KeyFindings research={localResearch} />)}

          
        </div>
      )}
    </div>
  );
}
