"use client";

import React, { createContext, useCallback, useContext, useState, useEffect, useRef } from "react";
import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";
import type { StrategyBrief } from "@/types/strategy";
import type { Commitment } from "@/types/commitment";
import type { DealOutcome } from "@/types/agents";
import { clearLiveSnapshots } from "@/lib/context/liveSnapshot";

/**
 * Where the pre-meeting brief pipeline is for a meeting. Kept here rather than in
 * the brief component so leaving the page (e.g. to rehearse) and coming back does
 * not start a second run: only an aborted run is restarted.
 */
export interface BriefRun {
  status: "running" | "aborted" | "failed" | "done";
  /** Why the run failed, shown with the Retry button. */
  error?: string;
}

/** True for the placeholder brief the orchestrator returns when the strategy step fails. */
export function isErrorBrief(strategy: StrategyBrief | null | undefined): boolean {
  return !!strategy?.situationAnalysis?.includes("[ERROR:");
}

interface MeetingContextType {
  meetingId: string | null;
  setup: MeetingSetup | null;
  research: ResearchSummary | null;
  strategy: StrategyBrief | null;
  fullTranscript: string | null;
  commitments: Commitment[] | null;
  /** The live deal sheet and concessions when the meeting ended. */
  dealOutcome: DealOutcome | null;
  setMeetingData: (meetingId: string, setup: MeetingSetup) => void;
  setAnalysisData: (research: ResearchSummary, strategy: StrategyBrief) => void;
  setRecapData: (transcript: string, commitments: Commitment[], dealOutcome?: DealOutcome) => void;
  clearMeetingData: () => void;
  getBriefRun: (meetingId: string) => BriefRun | undefined;
  setBriefRun: (meetingId: string, run: BriefRun) => void;
}

const MeetingContext = createContext<MeetingContextType | undefined>(undefined);

export function MeetingProvider({ children }: { children: React.ReactNode }) {
  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [setup, setSetup] = useState<MeetingSetup | null>(null);
  const [research, setResearch] = useState<ResearchSummary | null>(null);
  const [strategy, setStrategy] = useState<StrategyBrief | null>(null);
  const [fullTranscript, setFullTranscript] = useState<string | null>(null);
  const [commitments, setCommitments] = useState<Commitment[] | null>(null);
  const [dealOutcome, setDealOutcome] = useState<DealOutcome | null>(null);
  const [isInitialized, setIsInitialized] = useState(false);
  // A ref, not state: the guard must update synchronously and needs no re-render.
  const briefRuns = useRef(new Map<string, BriefRun>());
  const getBriefRun = useCallback((id: string) => briefRuns.current.get(id), []);
  const setBriefRun = useCallback((id: string, run: BriefRun) => {
    briefRuns.current.set(id, run);
  }, []);

  // Persist to localStorage so accidental refreshes don't lose the setup
  useEffect(() => {
    const storedId = localStorage.getItem("meetingId");
    const storedSetup = localStorage.getItem("meetingSetup");
    const storedResearch = localStorage.getItem("meetingResearch");
    const storedStrategy = localStorage.getItem("meetingStrategy");
    const storedTranscript = localStorage.getItem("meetingTranscript");
    const storedCommitments = localStorage.getItem("meetingCommitments");
    const storedDeal = localStorage.getItem("meetingDealOutcome");
    
    if (storedId && storedSetup) {
      try {
        setMeetingId(storedId);
        setSetup(JSON.parse(storedSetup));
      } catch (e) {
        console.error("Failed to restore meeting setup from storage", e);
      }
    }
    if (storedResearch) {
      try { setResearch(JSON.parse(storedResearch)); } catch {}
    }
    if (storedStrategy) {
      try {
        const parsed = JSON.parse(storedStrategy) as StrategyBrief;
        if (!isErrorBrief(parsed)) setStrategy(parsed);
      } catch {}
    }
    if (storedTranscript) {
      setFullTranscript(storedTranscript);
    }
    if (storedCommitments) {
      try { setCommitments(JSON.parse(storedCommitments)); } catch {}
    }
    if (storedDeal) {
      try { setDealOutcome(JSON.parse(storedDeal)); } catch {}
    }
    
    setIsInitialized(true);
  }, []);

  const setMeetingData = (id: string, newSetup: MeetingSetup) => {
    setMeetingId(id);
    setSetup(newSetup);
    setResearch(null);
    setStrategy(null);
    setFullTranscript(null);
    setCommitments(null);
    setDealOutcome(null);
    localStorage.setItem("meetingId", id);
    localStorage.setItem("meetingSetup", JSON.stringify(newSetup));
    localStorage.removeItem("meetingResearch");
    localStorage.removeItem("meetingStrategy");
    localStorage.removeItem("meetingTranscript");
    localStorage.removeItem("meetingCommitments");
    localStorage.removeItem("meetingDealOutcome");
    clearLiveSnapshots();
  };

  const setAnalysisData = (newResearch: ResearchSummary, newStrategy: StrategyBrief) => {
    setResearch(newResearch);

    // A fallback error brief is never stored, in memory or on disk: other pages
    // (rehearsal, live coach) would treat its "[ERROR: ...]" text as a real brief.
    // The research is kept so a retry only has to rebuild the strategy.
    if (isErrorBrief(newStrategy)) {
      setStrategy(null);
      localStorage.setItem("meetingResearch", JSON.stringify(newResearch));
      localStorage.removeItem("meetingStrategy");
      return;
    }
    setStrategy(newStrategy);
    localStorage.setItem("meetingResearch", JSON.stringify(newResearch));
    localStorage.setItem("meetingStrategy", JSON.stringify(newStrategy));
  };

  const setRecapData = (transcript: string, newCommitments: Commitment[], newDeal?: DealOutcome) => {
    setFullTranscript(transcript);
    setCommitments(newCommitments);
    setDealOutcome(newDeal ?? null);
    localStorage.setItem("meetingTranscript", transcript);
    localStorage.setItem("meetingCommitments", JSON.stringify(newCommitments));
    if (newDeal) localStorage.setItem("meetingDealOutcome", JSON.stringify(newDeal));
    else localStorage.removeItem("meetingDealOutcome");
  };

  const clearMeetingData = () => {
    setMeetingId(null);
    setSetup(null);
    setResearch(null);
    setStrategy(null);
    setFullTranscript(null);
    setCommitments(null);
    setDealOutcome(null);
    localStorage.removeItem("meetingId");
    localStorage.removeItem("meetingSetup");
    localStorage.removeItem("meetingResearch");
    localStorage.removeItem("meetingStrategy");
    localStorage.removeItem("meetingTranscript");
    localStorage.removeItem("meetingCommitments");
    localStorage.removeItem("meetingDealOutcome");
    clearLiveSnapshots();
  };

  if (!isInitialized) {
    return null; 
  }

  return (
    <MeetingContext.Provider value={{ meetingId, setup, research, strategy, fullTranscript, commitments, dealOutcome, setMeetingData, setAnalysisData, setRecapData, clearMeetingData, getBriefRun, setBriefRun }}>
      {children}
    </MeetingContext.Provider>
  );
}

export function useMeeting() {
  const context = useContext(MeetingContext);
  if (!context) {
    throw new Error("useMeeting must be used within a MeetingProvider");
  }
  return context;
}
