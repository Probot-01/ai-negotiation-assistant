"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { RecordingConsentDialog } from "./RecordingConsentDialog";
import { fetchConsentOnRecord } from "./consentStatus";

interface UseRecordingConsentOptions {
  meetingId: string | null;
  userName?: string;
  userCompany?: string;
}

/**
 * Gate for live capture. `ensureConsent()` resolves true right away once consent was confirmed
 * for this meeting; otherwise it opens the consent dialog and resolves when the user confirms
 * (true) or cancels (false). Render `consentDialog` anywhere in the page. Consent already on
 * record for the meeting (an earlier visit, before a refresh) counts as confirmed.
 */
export function useRecordingConsent({ meetingId, userName, userCompany }: UseRecordingConsentOptions) {
  const [confirmedFor, setConfirmedFor] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const resolverRef = useRef<((ok: boolean) => void) | null>(null);

  const consentGranted = meetingId !== null && confirmedFor === meetingId;

  useEffect(() => {
    if (!meetingId) return;
    let cancelled = false;
    void fetchConsentOnRecord(meetingId).then(onRecord => {
      if (onRecord && !cancelled) setConfirmedFor(meetingId);
    });
    return () => {
      cancelled = true;
    };
  }, [meetingId]);

  const settle = useCallback((ok: boolean) => {
    setOpen(false);
    resolverRef.current?.(ok);
    resolverRef.current = null;
  }, []);

  const ensureConsent = useCallback((): Promise<boolean> => {
    if (!meetingId) return Promise.resolve(false);
    if (confirmedFor === meetingId) return Promise.resolve(true);
    resolverRef.current?.(false);
    setOpen(true);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, [meetingId, confirmedFor]);

  const onConfirmed = useCallback(() => {
    setConfirmedFor(meetingId);
    settle(true);
  }, [meetingId, settle]);

  const onCancel = useCallback(() => settle(false), [settle]);

  const consentDialog = meetingId ? (
    <RecordingConsentDialog
      open={open}
      meetingId={meetingId}
      userName={userName}
      userCompany={userCompany}
      onConfirmed={onConfirmed}
      onCancel={onCancel}
    />
  ) : null;

  return { consentGranted, ensureConsent, consentDialog };
}
