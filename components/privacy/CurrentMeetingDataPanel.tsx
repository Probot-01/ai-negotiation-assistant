"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useMeeting } from "@/lib/context/MeetingContext";
import { DeleteMeetingDataButton } from "./DeleteMeetingDataButton";

/** Lets the user wipe the meeting this browser is holding, from the server and from local storage. */
export function CurrentMeetingDataPanel() {
  const { meetingId, setup, clearMeetingData } = useMeeting();
  const router = useRouter();

  if (!meetingId) {
    return <p className="text-sm text-neutral-500">This browser isn&apos;t holding any meeting right now.</p>;
  }

  const label = setup?.counterpartyCompany ? `your meeting with ${setup.counterpartyCompany}` : "the current meeting";

  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-neutral-300">This browser is holding {label}.</p>
      <div className="flex flex-wrap items-start gap-3">
        <DeleteMeetingDataButton
          meetingId={meetingId}
          onDeleted={() => {
            clearMeetingData();
            router.push("/setup");
          }}
        />
        <button
          type="button"
          onClick={() => clearMeetingData()}
          className="px-6 py-2 border border-neutral-700 text-neutral-300 hover:bg-neutral-800 rounded-lg font-bold transition-colors"
        >
          Clear it from this browser only
        </button>
      </div>
    </div>
  );
}
