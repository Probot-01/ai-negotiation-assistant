"use client";

import React, { useState } from "react";

interface DeleteMeetingDataButtonProps {
  meetingId: string;
  /** Called after the server confirmed the delete, to clear browser state and navigate away. */
  onDeleted: () => void;
  className?: string;
}

/**
 * Permanently deletes everything stored for one meeting: research and transcript embeddings,
 * the knowledge graph, the outcome record and the consent log.
 */
export function DeleteMeetingDataButton({ meetingId, onDeleted, className }: DeleteMeetingDataButtonProps) {
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDelete = async () => {
    if (!confirm("Delete everything stored for this meeting? This can't be undone.")) return;
    setIsDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/delete?meetingId=${encodeURIComponent(meetingId)}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Delete failed");
      }
      onDeleted();
    } catch (err) {
      console.error("[DeleteMeetingData]", err);
      const reason = err instanceof Error && err.message !== "Delete failed" ? ` ${err.message}` : "";
      setError(`Couldn't delete this meeting's data, and nothing was removed from this browser.${reason}`);
      setIsDeleting(false);
    }
  };

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        disabled={isDeleting}
        onClick={handleDelete}
        className={
          className ??
          "px-6 py-2 border border-red-500 text-red-500 hover:bg-red-500 hover:text-white rounded-lg font-bold transition-colors disabled:opacity-50"
        }
      >
        {isDeleting ? "Deleting..." : "Delete this meeting's data"}
      </button>
      {error && <p className="text-sm text-red-400">{error}</p>}
    </div>
  );
}
