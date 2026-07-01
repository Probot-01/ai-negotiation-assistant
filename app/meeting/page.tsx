"use client";

import React, { useEffect } from "react";
import { PreMeetingBrief } from "./PreMeetingBrief";
import { LiveMonitorPanel } from "./LiveMonitorPanel";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { useMeeting } from "@/lib/context/MeetingContext";
import { useRouter } from "next/navigation";

export default function MeetingPage() {
  const { meetingId, setup } = useMeeting();
  const router = useRouter();

  useEffect(() => {
    if (!meetingId || !setup) {
      router.push("/setup?error=missing_data");
    }
  }, [meetingId, setup, router]);

  if (!meetingId || !setup) {
    return null; // Will redirect
  }

  return (
    <div className="flex flex-col md:flex-row h-screen bg-neutral-950 overflow-hidden">
      {/* Left Panel: Research & Strategy Brief */}
      <div className="w-full md:w-1/3 md:min-w-[400px] md:max-w-[500px] h-[50vh] md:h-full shrink-0 relative z-10 shadow-[4px_0_24px_rgba(0,0,0,0.5)]">
        <ErrorBoundary fallbackMessage="Failed to load strategy brief.">
          <PreMeetingBrief />
        </ErrorBoundary>
      </div>

      {/* Right Panel: Live Conversation & Tactical Insights */}
      <div className="flex-1 h-[50vh] md:h-full p-4 bg-neutral-950 min-w-0">
        <ErrorBoundary fallbackMessage="Live monitor panel crashed. Transcript may still be running in the background.">
          <LiveMonitorPanel />
        </ErrorBoundary>
      </div>
    </div>
  );
}
