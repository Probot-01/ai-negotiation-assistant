"use client";

import React, { createContext, useContext, useState, useEffect } from "react";
import type { MeetingSetup } from "@/types/meeting";
import type { ResearchSummary } from "@/types/research";
import type { StrategyBrief } from "@/types/strategy";
import type { Commitment } from "@/types/commitment";
import { clearLiveSnapshots } from "@/lib/context/liveSnapshot";

interface MeetingContextType {
  meetingId: string | null;
  setup: MeetingSetup | null;
  research: ResearchSummary | null;
  strategy: StrategyBrief | null;
  fullTranscript: string | null;
  commitments: Commitment[] | null;
  setMeetingData: (meetingId: string, setup: MeetingSetup) => void;
  setAnalysisData: (research: ResearchSummary, strategy: StrategyBrief) => void;
  setRecapData: (transcript: string, commitments: Commitment[]) => void;
  clearMeetingData: () => void;
}

const MeetingContext = createContext<MeetingContextType | undefined>(undefined);

export function MeetingProvider({ children }: { children: React.ReactNode }) {
  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [setup, setSetup] = useState<MeetingSetup | null>(null);
  const [research, setResearch] = useState<ResearchSummary | null>(null);
  const [strategy, setStrategy] = useState<StrategyBrief | null>(null);
  const [fullTranscript, setFullTranscript] = useState<string | null>(null);
  const [commitments, setCommitments] = useState<Commitment[] | null>(null);
  const [isInitialized, setIsInitialized] = useState(false);

  // Persist to localStorage so accidental refreshes don't lose the setup
  useEffect(() => {
    const storedId = localStorage.getItem("meetingId");
    const storedSetup = localStorage.getItem("meetingSetup");
    const storedResearch = localStorage.getItem("meetingResearch");
    const storedStrategy = localStorage.getItem("meetingStrategy");
    const storedTranscript = localStorage.getItem("meetingTranscript");
    const storedCommitments = localStorage.getItem("meetingCommitments");
    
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
      try { setStrategy(JSON.parse(storedStrategy)); } catch {}
    }
    if (storedTranscript) {
      setFullTranscript(storedTranscript);
    }
    if (storedCommitments) {
      try { setCommitments(JSON.parse(storedCommitments)); } catch {}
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
    localStorage.setItem("meetingId", id);
    localStorage.setItem("meetingSetup", JSON.stringify(newSetup));
    localStorage.removeItem("meetingResearch");
    localStorage.removeItem("meetingStrategy");
    localStorage.removeItem("meetingTranscript");
    localStorage.removeItem("meetingCommitments");
    clearLiveSnapshots();
  };

  const setAnalysisData = (newResearch: ResearchSummary, newStrategy: StrategyBrief) => {
    setResearch(newResearch);
    setStrategy(newStrategy);
    
    // Do not cache fallback error strategies so the user isn't permanently locked out
    const hasError = newStrategy.situationAnalysis?.includes("[ERROR:");
    if (!hasError) {
      localStorage.setItem("meetingResearch", JSON.stringify(newResearch));
      localStorage.setItem("meetingStrategy", JSON.stringify(newStrategy));
    }
  };

  const setRecapData = (transcript: string, newCommitments: Commitment[]) => {
    setFullTranscript(transcript);
    setCommitments(newCommitments);
    localStorage.setItem("meetingTranscript", transcript);
    localStorage.setItem("meetingCommitments", JSON.stringify(newCommitments));
  };

  const clearMeetingData = () => {
    setMeetingId(null);
    setSetup(null);
    setResearch(null);
    setStrategy(null);
    setFullTranscript(null);
    setCommitments(null);
    localStorage.removeItem("meetingId");
    localStorage.removeItem("meetingSetup");
    localStorage.removeItem("meetingResearch");
    localStorage.removeItem("meetingStrategy");
    localStorage.removeItem("meetingTranscript");
    localStorage.removeItem("meetingCommitments");
    clearLiveSnapshots();
  };

  if (!isInitialized) {
    return null; 
  }

  return (
    <MeetingContext.Provider value={{ meetingId, setup, research, strategy, fullTranscript, commitments, setMeetingData, setAnalysisData, setRecapData, clearMeetingData }}>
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
