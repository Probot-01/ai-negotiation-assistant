"use client";

import React, { useState, useRef, useEffect, useMemo } from "react";
import { useMeeting } from "@/lib/context/MeetingContext";
import type { LiveInsight } from "@/types/insight";
import type { Commitment } from "@/types/commitment";
import { useRouter } from "next/navigation";
import { AudioCapture, type CaptureMode } from "@/lib/audio/audioCapture";
import { loadDefaultLanguage } from "@/lib/audio/languages";
import { useRecordingConsent } from "@/components/consent/useRecordingConsent";
import type { Concession, DealTerm, LiveResume, PersonRead, WalkAwayStatus } from "@/types/agents";
import { WalkAwayAlert } from "./WalkAwayAlert";
import { DealSheet } from "./DealSheet";
import { DeepRead } from "./DeepRead";
import { TalkTimeCoach } from "./TalkTimeCoach";
import { InsightFeedback, sendInsightFeedback, type Vote } from "./InsightFeedback";
import { CoachOverlay } from "./CoachOverlay";
import { loadLiveSnapshot, saveLiveSnapshot, type TranscriptSegment } from "@/lib/context/liveSnapshot";
import { SpeakerNames } from "./SpeakerNames";
import {
  contactsFromSetup,
  namesForCoach,
  plainProfile,
  rolesForCoach,
  sideOf,
  theirLabel,
  theirVoices,
  voiceKeyOf,
  type SpeakerNames as SpeakerNameMap,
  type SpeakerProfile,
} from "@/lib/context/speakers";
import { appendFinal, segmentsNotInResume, tipsByTier, toOutgoing, withInterimAsFinal, type QueuedSegment } from "./liveMonitorHelpers";
import { ServiceBanner } from "./ServiceBanner";
import { MeetingCost } from "./MeetingCost";
import { isClaudeFailure, serviceIssues, type ClaudeFailure } from "@/lib/live/serviceStatus";

type SpeakerMapping = "me" | "them"; // 'me' == 'us' in API
type InsightWithFade = LiveInsight & { faded?: boolean };

/** Longest a non-urgent tip waits for a natural pause before it is shown anyway. */
const MAX_HOLD_FOR_PAUSE_MS = 15000;

/** How often queued transcript is sent to /api/analyze. The server decides when to run the LLM. */
const ANALYZE_FLUSH_INTERVAL_MS = 4000;

/** How often the server is checked while it isn't answering, so the banner clears when it's back. */
const HEALTH_RETRY_MS = 5000;

export function LiveMonitorPanel() {
  const { meetingId, setup, research, strategy, setRecapData } = useMeeting();
  const router = useRouter();
  
  const [isListening, setIsListening] = useState(false);
  const [speaker0Is, setSpeaker0Is] = useState<SpeakerMapping>("me");
  const [speakerNames, setSpeakerNames] = useState<SpeakerNameMap>({});
  
  const { consentGranted, ensureConsent, consentDialog } = useRecordingConsent({
    meetingId,
    userName: setup?.userName,
    userCompany: setup?.userCompany,
  });
  
  const [transcript, setTranscript] = useState<TranscriptSegment[]>([]);
  
  const [insights, setInsights] = useState<InsightWithFade[]>([]);
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [dealSheet, setDealSheet] = useState<DealTerm[]>([]);
  const [walkAway, setWalkAway] = useState<WalkAwayStatus | null>(null);
  const [concessions, setConcessions] = useState<Concession[]>([]);
  const [people, setPeople] = useState<PersonRead[]>([]);
  const [restored, setRestored] = useState(false);
  const [votes, setVotes] = useState<Record<string, Vote>>({});
  // Non-urgent tips wait here for a natural pause so they don't land mid-sentence.
  const heldInsightsRef = useRef<InsightWithFade[]>([]);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [heldCount, setHeldCount] = useState(0);
  const isListeningRef = useRef(false);
  
  const [query, setQuery] = useState("");
  const [queryResponse, setQueryResponse] = useState<string | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [isQuerying, setIsQuerying] = useState(false);

  const captureRef = useRef<AudioCapture | null>(null);
  // Guards Start against a second click while the first is still asking for permissions.
  const startingRef = useRef(false);
  const [starting, setStarting] = useState(false);
  // A stopped capture still waiting for Deepgram's last words; a new Start waits for it.
  const stoppingRef = useRef<Promise<void> | null>(null);
  const isFirstCallRef = useRef(true);
  const [audioStatus, setAudioStatus] = useState<string>('idle');
  const [captureMode, setCaptureMode] = useState<CaptureMode | null>(null);
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);
  /** Words being spoken right now (not final yet), per speaker number. */
  const [interim, setInterim] = useState<Record<number, string>>({});
  // The same, with each voice, so Stop can keep words Deepgram never finalized.
  const interimRef = useRef<Record<number, { text: string; voice: number }>>({});
  const captureModeRef = useRef<CaptureMode | null>(null);
  captureModeRef.current = captureMode;

  // What's down right now, for the service banner.
  const [online, setOnline] = useState(true);
  const [serverUnreachable, setServerUnreachable] = useState(false);
  const [transcriptionError, setTranscriptionError] = useState<string | null>(null);
  const [coachFailures, setCoachFailures] = useState(0);
  const [coachReason, setCoachReason] = useState<ClaudeFailure | null>(null);
  // The page was reloaded (or came back from the back/forward cache) while listening.
  const [stoppedByReload, setStoppedByReload] = useState(false);
  // Set while the page is going away, so the saved snapshot still says listening was on.
  const unloadingRef = useRef(false);
  // Seconds of audio times channels sent to Deepgram, for the meeting's cost.
  const audioSecondsRef = useRef(0);
  const [audioChannelSeconds, setAudioChannelSeconds] = useState(0);
  // Bumped on every finished analysis, so the cost refreshes soon after Claude was called.
  const [analysisCount, setAnalysisCount] = useState(0);

  const coachWorked = () => {
    setCoachFailures(0);
    setCoachReason(null);
  };
  const coachFailed = (reason: ClaudeFailure) => {
    setCoachFailures(n => n + 1);
    setCoachReason(reason);
  };

  // Live analysis queue. Every final segment is queued and sent in batches; nothing is dropped.
  const speaker0IsRef = useRef<SpeakerMapping>(speaker0Is);
  const speakerNamesRef = useRef<SpeakerNameMap>(speakerNames);
  speakerNamesRef.current = speakerNames;
  const outgoingRef = useRef<QueuedSegment[]>([]);
  const analyzeInFlightRef = useRef(false);
  // Settles when the request in flight finishes, so Stop's last flush can wait for it.
  const inFlightRef = useRef<Promise<void> | null>(null);
  const serverHasPendingRef = useRef(false);
  const needsContextRef = useRef(true);
  // The server's prompt has no strategy yet (listening started before the brief finished).
  const serverHasStrategyRef = useRef(false);
  const flushTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Set when "Speaker 0 is" changes mid-meeting, so the server relabels the lines it already has.
  const mappingDirtyRef = useRef(false);
  useEffect(() => {
    if (speaker0IsRef.current === speaker0Is) return;
    speaker0IsRef.current = speaker0Is;
    if (captureModeRef.current === 'mic-only' && !isFirstCallRef.current) {
      mappingDirtyRef.current = true;
      void flushRef.current();
    }
  }, [speaker0Is]);

  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  // Restore the screen after a refresh. The server may still have the session; if it doesn't,
  // the next call gets a 409 and resends the plan together with this restored state.
  useEffect(() => {
    if (!meetingId) return;
    const snap = loadLiveSnapshot(meetingId);
    if (snap && snap.transcript.length > 0) {
      setSpeaker0Is(snap.speaker0Is);
      setSpeakerNames(snap.speakerNames);
      setTranscript(snap.transcript);
      setInsights(snap.insights);
      setCommitments(snap.commitments);
      setDealSheet(snap.dealSheet);
      setWalkAway(snap.walkAway);
      setConcessions(snap.concessions);
      setPeople(snap.people);
      isFirstCallRef.current = false;
      // Lines said just before the reload that never reached the coach go out now.
      if (snap.queued?.length) {
        outgoingRef.current.push(...snap.queued);
        setTimeout(() => void flushRef.current(), 0);
      }
      if (snap.wasListening) setStoppedByReload(true);
    }
    if (snap?.audioChannelSeconds) {
      audioSecondsRef.current = snap.audioChannelSeconds;
      setAudioChannelSeconds(snap.audioChannelSeconds);
    }
    setRestored(true);
  }, [meetingId]);

  // The latest screen state, for saving from event handlers (pagehide, after a flush).
  const snapshotRef = useRef({ speaker0Is, speakerNames, transcript, insights, commitments, dealSheet, walkAway, concessions, people, isListening });
  snapshotRef.current = { speaker0Is, speakerNames, transcript, insights, commitments, dealSheet, walkAway, concessions, people, isListening };

  /** Saves the screen now. `goingAway` also keeps words not final yet and tips still held. */
  const persistSnapshot = (goingAway = false) => {
    if (!meetingId || !restored) return;
    const { isListening: listening, ...state } = snapshotRef.current;
    let transcriptToSave = state.transcript;
    let insightsToSave = state.insights;
    const queued: QueuedSegment[] = [...outgoingRef.current];
    if (goingAway) {
      const merged = withInterimAsFinal(transcriptToSave, interimRef.current);
      transcriptToSave = merged.transcript;
      queued.push(...merged.added);
      insightsToSave = [...heldInsightsRef.current, ...insightsToSave].slice(0, 10);
    }
    saveLiveSnapshot(meetingId, {
      ...state,
      transcript: transcriptToSave,
      insights: insightsToSave,
      wasListening: listening || unloadingRef.current,
      queued,
      audioChannelSeconds: audioSecondsRef.current,
    });
  };
  const persistRef = useRef(persistSnapshot);
  persistRef.current = persistSnapshot;

  useEffect(() => {
    if (!meetingId || !restored) return;
    persistRef.current();
  }, [meetingId, restored, speaker0Is, speakerNames, transcript, insights, commitments, dealSheet, walkAway, concessions, people, isListening, audioChannelSeconds]);

  // Count the audio streamed to Deepgram (billed per minute and per channel).
  useEffect(() => {
    if (audioStatus !== 'active' && audioStatus !== 'reconnecting') return;
    let ticks = 0;
    const timer = setInterval(() => {
      audioSecondsRef.current += captureModeRef.current === 'two-channel' ? 2 : 1;
      if (++ticks % 5 === 0) setAudioChannelSeconds(audioSecondsRef.current);
    }, 1000);
    return () => {
      clearInterval(timer);
      setAudioChannelSeconds(audioSecondsRef.current);
    };
  }, [audioStatus]);

  // Network state for the banner. Deepgram reconnects by itself when the network is back.
  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  // While the server isn't answering, check it every few seconds so the banner clears by itself.
  useEffect(() => {
    if (!serverUnreachable || !online) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (res.ok) {
          setServerUnreachable(false);
          void flushRef.current();
        }
      } catch {
        /* still down */
      }
    }, HEALTH_RETRY_MS);
    return () => clearInterval(timer);
  }, [serverUnreachable, online]);

  // Closing or reloading the tab mid-meeting stops listening: ask first.
  useEffect(() => {
    if (!isListening) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isListening]);

  const toSpeaker = (speakerId: number): "us" | "them" => sideOf(speakerId, speaker0Is);

  const spokenLines = useMemo(
    () => transcript.map(s => ({ speaker: sideOf(s.speakerId, speaker0Is), text: s.text })),
    [transcript, speaker0Is]
  );

  // Several people can speak for the other side; each voice can be given a name.
  const voices = useMemo(() => theirVoices(transcript, speaker0Is), [transcript, speaker0Is]);
  const contacts = useMemo(() => contactsFromSetup(setup), [setup]);
  const lastSaid = useMemo(() => {
    const out: Record<string, string> = {};
    for (const seg of transcript) {
      if (sideOf(seg.speakerId, speaker0Is) === "them") out[voiceKeyOf(seg)] = seg.text.slice(-60);
    }
    return out;
  }, [transcript, speaker0Is]);

  const labelOf = (seg: Pick<TranscriptSegment, "speakerId" | "voice">): string =>
    sideOf(seg.speakerId, speaker0Is) === "us" ? "Me" : theirLabel(voiceKeyOf(seg), speakerNames, voices);

  /** A transcript line for the recap and questions: "Me: ...", "Counterparty (Priya, CFO): ..." or "Counterparty (Speaker 2): ...". */
  const transcriptLine = (seg: TranscriptSegment): string => {
    if (sideOf(seg.speakerId, speaker0Is) === "us") return `Me: ${seg.text}`;
    const key = voiceKeyOf(seg);
    const who = plainProfile(speakerNames[key]) || (voices.length > 1 ? theirLabel(key, {}, voices) : "");
    return `Counterparty${who ? ` (${who})` : ""}: ${seg.text}`;
  };

  /** First name-ish label for a voice on their side, for "Priya said:"; "They" when unnamed. */
  const nameOfVoice = (voice: string | undefined): string | undefined =>
    voice !== undefined ? speakerNames[voice]?.name.trim() || undefined : undefined;

  // The coach's read of each person, matched to their voice by the label the user gave.
  const readsByVoice = useMemo(() => {
    const out: Record<string, PersonRead> = {};
    for (const voice of voices) {
      const label = plainProfile(speakerNames[voice]);
      const read = label ? people.find(p => p.name === label) : undefined;
      if (read) out[voice] = read;
    }
    return out;
  }, [voices, speakerNames, people]);

  /** Everyone the user named on their side, with the part they set and the coach's last read. */
  const peopleForRecap = (): PersonRead[] =>
    voices.flatMap(voice => {
      const profile = speakerNames[voice];
      const name = plainProfile(profile);
      if (!name) return [];
      const read = readsByVoice[voice];
      return [{
        name,
        ...(profile?.dealRole ? { dealRole: profile.dealRole } : {}),
        stance: read?.stance ?? "unclear",
        caresAbout: read?.caresAbout ?? "",
        updatedAt: read?.updatedAt ?? new Date().toISOString(),
      }];
    });

  const renameVoice = (voice: string, profile: SpeakerProfile) => {
    setSpeakerNames(prev => ({ ...prev, [voice]: profile }));
  };

  const showInsights = (list: InsightWithFade[]) => {
    if (list.length === 0) return;
    setInsights(prev => [...list, ...prev].slice(0, 10));
    list.forEach(ins => {
      if (ins.tier === "pause") {
        // Fade three minutes after it was actually shown.
        setTimeout(() => {
          setInsights(current => current.map(c => c.id === ins.id ? { ...c, faded: true } : c));
        }, 180000);
      }
    });
  };

  const releaseHeldInsights = () => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
    const held = heldInsightsRef.current.splice(0);
    setHeldCount(0);
    showInsights(held);
  };

  // The newest live state applied so far; an older snapshot arriving late must not overwrite it.
  const stateVersionRef = useRef(-1);

  const applyAnalysis = (data: {
    insights?: LiveInsight[];
    commitments?: Commitment[];
    dealSheet?: DealTerm[];
    walkAway?: WalkAwayStatus | null;
    concessions?: Concession[];
    people?: PersonRead[];
    version?: number;
  }) => {
    const stale = typeof data.version === "number" && data.version < stateVersionRef.current;
    if (typeof data.version === "number" && !stale) stateVersionRef.current = data.version;
    if (!stale) {
      if (data.dealSheet) setDealSheet(data.dealSheet);
      if (data.concessions) setConcessions(data.concessions);
      if (data.people) setPeople(data.people);
      if (data.walkAway !== undefined) setWalkAway(data.walkAway);
    }
    if (data.insights?.length) {
      const fresh: InsightWithFade[] = data.insights.map((i: LiveInsight) => ({ ...i, faded: false }));
      // Urgent tips show now; the rest wait for a pause while audio is live.
      const holdThese = (i: InsightWithFade) => i.tier === "pause" && isListeningRef.current;
      showInsights(fresh.filter(i => !holdThese(i)));
      const later = fresh.filter(holdThese);
      if (later.length) {
        heldInsightsRef.current.push(...later);
        setHeldCount(heldInsightsRef.current.length);
        if (!holdTimerRef.current) holdTimerRef.current = setTimeout(releaseHeldInsights, MAX_HOLD_FOR_PAUSE_MS);
      }
    }
    if (!stale && data.commitments?.length) {
      const serverCommitments = data.commitments;
      // Keep the user's confirm ticks; the server doesn't know about them.
      setCommitments(prev => serverCommitments.map(c => ({
        ...c,
        confirmed: prev.find(p => p.id === c.id)?.confirmed ?? c.confirmed,
      })));
    }
  };

  // Live results pushed by the server as soon as Claude returns them. If the stream is down,
  // the server falls back to returning results on the regular /api/analyze requests.
  const applyAnalysisRef = useRef(applyAnalysis);
  applyAnalysisRef.current = applyAnalysis;
  useEffect(() => {
    if (!meetingId || typeof EventSource === "undefined") return;
    const es = new EventSource(`/api/analyze/stream?meetingId=${encodeURIComponent(meetingId)}`);
    es.addEventListener("analysis", (e) => {
      try {
        applyAnalysisRef.current(JSON.parse((e as MessageEvent<string>).data));
        coachWorked();
        setAnalysisCount(n => n + 1);
      } catch (err) {
        console.error("[Analyze stream] Bad event:", err);
      }
    });
    es.addEventListener("analysis-error", (e) => {
      try {
        const data = JSON.parse((e as MessageEvent<string>).data);
        if (data.capReached) setCaptureNotice(data.message);
        else coachFailed(isClaudeFailure(data.reason) ? data.reason : "failed");
      } catch {
        /* ignore */
      }
    });
    return () => es.close();
  }, [meetingId]);

  /** What the server needs to pick up where it left off if it lost the session (restart). */
  const buildResume = (): LiveResume | undefined => {
    if (isFirstCallRef.current) return undefined;
    return {
      turns: transcript.filter(s => s.text.trim()).slice(-300).map(s => {
        const speaker = toSpeaker(s.speakerId);
        return speaker === "them" ? { speaker, text: s.text, voice: voiceKeyOf(s) } : { speaker, text: s.text };
      }),
      dealSheet,
      walkAway,
      concessions,
      commitments,
      insightTexts: insights.map(i => i.text).slice(0, 50),
      people,
    };
  };

  const flushToAnalyze = async () => {
    if (!meetingId || analyzeInFlightRef.current) return;
    const mappingChanged = mappingDirtyRef.current;
    if (outgoingRef.current.length === 0 && !serverHasPendingRef.current && !mappingChanged) return;

    const queued = outgoingRef.current.splice(0);
    const sendContext = isFirstCallRef.current || needsContextRef.current;
    const resume = sendContext ? buildResume() : undefined;
    const outgoing = queued.map(q => toOutgoing(q, speaker0IsRef.current));
    // After a 409 the resumed transcript already has the queued lines; don't send them twice.
    const segments = resume ? segmentsNotInResume(outgoing, resume.turns) : outgoing;
    // Until the server's prompt has the strategy, keep sending the plan (without the live state):
    // the brief may still have been streaming when listening started.
    const sendPlan = sendContext || (!serverHasStrategyRef.current && Boolean(strategy));
    const micOnly = captureModeRef.current === 'mic-only';
    mappingDirtyRef.current = false;
    analyzeInFlightRef.current = true;
    let settle!: () => void;
    inFlightRef.current = new Promise<void>(resolve => { settle = resolve; });
    try {
      const r = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          meetingId,
          segments,
          isFirstCall: isFirstCallRef.current,
          speakerNames: namesForCoach(speakerNamesRef.current),
          speakerRoles: rolesForCoach(speakerNamesRef.current),
          ...(micOnly ? { speaker0Is: speaker0IsRef.current } : {}),
          context: sendPlan && setup ? { setup, research, strategy, ...(sendContext ? { resume } : {}) } : undefined,
        })
      });

      if (r.status !== 502 && r.status !== 503 && r.status !== 504) setServerUnreachable(false);
      if (r.status === 409) {
        // Server lost the session (restart). Segments were not stored: requeue and resend with the plan.
        outgoingRef.current.unshift(...queued);
        needsContextRef.current = true;
        mappingDirtyRef.current = mappingDirtyRef.current || mappingChanged;
        // The new server session counts its state versions from scratch.
        stateVersionRef.current = -1;
        return;
      }
      // From here on the server has stored the segments, even if the analysis itself failed.
      isFirstCallRef.current = false;
      needsContextRef.current = false;
      if (!r.ok) {
        serverHasPendingRef.current = true;
        if (r.status === 402) {
          const data = await r.json().catch(() => ({}));
          setCaptureNotice(data.error || "This meeting has reached its AI spending cap.");
          serverHasPendingRef.current = false;
          return;
        }
        const data = await r.json().catch(() => ({}));
        if (isClaudeFailure(data.reason)) {
          setServerUnreachable(false);
          coachFailed(data.reason);
        } else if (r.status === 502 || r.status === 503 || r.status === 504) {
          // A proxy answering for a server that's down or restarting.
          setServerUnreachable(true);
        } else {
          coachFailed("failed");
        }
        console.error('[Analyze] Error:', r.status, data.error ?? '');
        return;
      }
      const data = await r.json();
      serverHasPendingRef.current = Boolean(data.pending);
      serverHasStrategyRef.current = Boolean(data.hasStrategy);
      if (data.analyzed) setAnalysisCount(n => n + 1);
      // Analysed, or nothing left waiting on the server: no failure is outstanding.
      if (data.analyzed || !data.pending) coachWorked();
      applyAnalysis(data);
    } catch (err) {
      // Network failure: we don't know if the server got them, so requeue rather than lose them.
      outgoingRef.current.unshift(...queued);
      mappingDirtyRef.current = mappingDirtyRef.current || mappingChanged;
      if (navigator.onLine !== false) setServerUnreachable(true);
      console.error('[Analyze] Error:', err);
    } finally {
      analyzeInFlightRef.current = false;
      inFlightRef.current = null;
      settle();
      // The queue changed: save it, so a reload neither loses nor resends these lines.
      persistRef.current();
    }
  };

  // Keep the timer pointed at the latest flush function (it closes over meeting context).
  const flushRef = useRef(flushToAnalyze);
  flushRef.current = flushToAnalyze;

  useEffect(() => {
    if (!isListening) return;
    flushTimerRef.current = setInterval(() => { void flushRef.current(); }, ANALYZE_FLUSH_INTERVAL_MS);
    return () => {
      if (flushTimerRef.current) clearInterval(flushTimerRef.current);
      flushTimerRef.current = null;
    };
  }, [isListening]);

  // Stop capture when the panel goes away (navigation) or the page is closed, so the mic and the
  // Deepgram socket don't stay open in the background.
  useEffect(() => {
    const stopCapture = () => {
      const capture = captureRef.current;
      captureRef.current = null;
      if (capture) stoppingRef.current = capture.stop();
    };
    const onPageHide = () => {
      // Save first, with words still being spoken, and remember that listening was on.
      unloadingRef.current = isListeningRef.current;
      persistRef.current(true);
      stopCapture();
      // The page may come back from the back/forward cache: show capture as stopped.
      setIsListening(false);
      setAudioStatus('stopped');
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted && unloadingRef.current) setStoppedByReload(true);
      unloadingRef.current = false;
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      stopCapture();
      if (flushTimerRef.current) clearInterval(flushTimerRef.current);
      flushTimerRef.current = null;
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    };
  }, []);

  /** Shows a final line and queues it for the live coach. */
  const addFinalText = (text: string, speakerNum: number, voice: number) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setTranscript(prev => appendFinal(prev, trimmed, speakerNum, voice));

    // Queue for the live coach; the flush timer sends everything queued in one batch.
    outgoingRef.current.push({ speakerId: speakerNum, voice, text: trimmed });
    // A number from their side may cross the walk-away point: send it now for the instant check.
    if (sideOf(speakerNum, speaker0IsRef.current) === 'them' && /\d/.test(trimmed)) void flushRef.current();
  };

  const startListening = async () => {
    if (startingRef.current) return
    startingRef.current = true
    try {
      // Ask everyone for consent (once per meeting) before any audio leaves the browser.
      if (!(await ensureConsent())) return
      setStarting(true)

      // Short-lived Deepgram keys from the server; the main key never reaches the browser.
      // Fetched again on every reconnect, since each key only lives a few minutes.
      const getDeepgramKey = async () => {
        const tokenRes = await fetch('/api/deepgram/token', { cache: 'no-store' })
        const tokenData = await tokenRes.json()
        if (!tokenRes.ok || !tokenData.key) throw new Error(tokenData.error || 'No key returned')
        return tokenData.key as string
      }

      // Never two captures at once: finish the previous one (and its last words) first.
      const previous = captureRef.current
      captureRef.current = null
      if (previous) stoppingRef.current = previous.stop()
      if (stoppingRef.current) await stoppingRef.current
      stoppingRef.current = null

      setCaptureNotice(null)
      setTranscriptionError(null)
      setStoppedByReload(false)
      setInterim({})
      interimRef.current = {}
      const capture = new AudioCapture()
      captureRef.current = capture

      const started = await capture.start({
        getDeepgramKey,
        language: setup?.transcriptionLanguage ?? loadDefaultLanguage(),

        onModeChange: (mode) => {
          setCaptureMode(mode)
          // With two channels the mic is always you; the manual mapping only applies to mic-only.
          if (mode === 'two-channel') setSpeaker0Is('me')
        },

        onNotice: (message) => setCaptureNotice(message),

        onPause: () => {
          if (heldInsightsRef.current.length) releaseHeldInsights()
        },

        onTranscript: (text, speakerNum, isFinal, voice) => {
          // An empty interim result (Deepgram answering silence) clears the line like a final one.
          if (!isFinal && text.trim()) {
            interimRef.current = { ...interimRef.current, [speakerNum]: { text, voice } }
            setInterim(prev => ({ ...prev, [speakerNum]: text }))
            return
          }
          if (speakerNum in interimRef.current) {
            const rest = { ...interimRef.current }
            delete rest[speakerNum]
            interimRef.current = rest
          }
          setInterim(prev => {
            if (!(speakerNum in prev)) return prev
            const next = { ...prev }
            delete next[speakerNum]
            return next
          })
          addFinalText(text, speakerNum, voice)
        },

        onError: (error) => {
          // Shown in the service banner, which says to press Start Listening to try again.
          setTranscriptionError(error)
          setIsListening(false)
        },

        onStatusChange: (status) => {
          // A capture being replaced or torn down no longer drives the controls.
          if (captureRef.current !== capture) return
          setAudioStatus(status)
          // Stay "listening" through a reconnect: audio is buffered and sent once it's back.
          setIsListening(status === 'active' || status === 'reconnecting')
        }
      })

      if (!started && captureRef.current === capture) {
        // Start failed (permission denied, no AudioWorklet, ...): back to a clean idle state.
        captureRef.current = null
        setIsListening(false)
        setAudioStatus('idle')
        setInterim({})
        interimRef.current = {}
      }
    } finally {
      startingRef.current = false
      setStarting(false)
    }
  }

  const stopListening = async () => {
    const capture = captureRef.current
    captureRef.current = null
    setIsListening(false)
    setAudioStatus('stopped')
    releaseHeldInsights()
    if (capture) {
      stoppingRef.current = capture.stop()
      // Deepgram's last results arrive while this waits and are added like any other line.
      await stoppingRef.current
      stoppingRef.current = null
    }
    // Words still not final when Deepgram closed are kept as they were heard.
    for (const [speakerNum, { text, voice }] of Object.entries(interimRef.current)) {
      addFinalText(text, Number(speakerNum), voice)
    }
    interimRef.current = {}
    setInterim({})
    // Send whatever was said since the last flush, after any request still in flight.
    while (inFlightRef.current) await inFlightRef.current
    await flushRef.current()
    // A 409 requeued the lines to resend with the plan: one more try, since the timer has stopped.
    if (outgoingRef.current.length > 0 && needsContextRef.current) await flushRef.current()
  }

  const handleQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || !meetingId) return;

    setIsQuerying(true);
    setQueryError(null);
    try {
      const currentTranscript = transcript.map(transcriptLine).join('\n');

      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meetingId, question: query, transcript: currentTranscript })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setQueryError(data.error || "Could not answer that question. Try again.");
        return;
      }
      setQueryResponse(data.answer);
    } catch (err) {
      console.error("Query error:", err);
      setQueryError("Could not reach the coach. Check your connection and try again.");
    } finally {
      setIsQuerying(false);
    }
  };

  const dismissInsight = (id: string) => {
    setInsights(prev => prev.filter(i => i.id !== id));
  };

  const voteOnInsight = (insight: LiveInsight, vote: Vote | null) => {
    setVotes(prev => {
      const next = { ...prev };
      if (vote) next[insight.id] = vote;
      else delete next[insight.id];
      return next;
    });
    if (meetingId) void sendInsightFeedback(meetingId, insight, vote);
  };

  const toggleCommitment = (id: string) => {
    setCommitments(prev => prev.map(c => c.id === id ? { ...c, confirmed: !c.confirmed } : c));
  };

  // The latest meeting state, for reading after Stop has drained Deepgram's last words.
  const latestRef = useRef({ transcript, commitments, dealSheet, concessions, peopleForRecap });
  latestRef.current = { transcript, commitments, dealSheet, concessions, peopleForRecap };
  const [ending, setEnding] = useState(false);

  const handleEndMeeting = async () => {
    if (ending) return;
    if (transcript.map(transcriptLine).join("\n").trim().length < 10) {
      alert('No transcript recorded yet. Please record some of the meeting before ending.');
      return;
    }

    setEnding(true);
    const stopped = stopListening();
    // Wait for Deepgram's final results, then one render so they are in state, before the recap reads it.
    // The last analysis flush can keep running; the recap doesn't need it.
    if (stoppingRef.current) await stoppingRef.current.catch(() => {});
    await new Promise((r) => setTimeout(r, 50));
    void stopped;

    const latest = latestRef.current;
    const fullTranscript = latest.transcript.map(transcriptLine).join("\n");
    setRecapData(fullTranscript, latest.commitments, {
      dealSheet: latest.dealSheet,
      concessions: latest.concessions,
      people: latest.peopleForRecap(),
    });
    router.push("/recap");
  };

  if (!meetingId) {
    return <div className="flex-1 flex items-center justify-center text-neutral-500 p-6">No meeting context.</div>;
  }

  // Commitments go to the Commitment Log quietly; the banner is for things to act on now.
  const { interrupt: interruptInsights, pause: pauseInsights, query: queryInsights } = tipsByTier(insights);
  const issues = serviceIssues({
    online,
    serverUnreachable,
    audioStatus,
    transcriptionError,
    coachFailures,
    coachReason,
    stoppedByReload,
  });

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {consentDialog}
      <ServiceBanner
        issues={issues}
        onResume={startListening}
        resumeDisabled={starting || audioStatus === 'requesting'}
      />
      <WalkAwayAlert status={walkAway} condition={setup?.walkAwayCondition ?? ""} />

      {/* Top Banner for Interrupt Tier */}
      {interruptInsights.length > 0 && (
        <div className="flex flex-col gap-2 mb-4 shrink-0">
          {interruptInsights.map(insight => (
            <div
              key={insight.id}
              role="alert"
              className={`relative border-l-4 border-t border-r border-b rounded-r-lg p-3 shadow-lg ${
                insight.type === "warning"
                  ? "bg-red-950/40 border-l-red-500 border-red-900 shadow-red-900/20"
                  : "bg-amber-950/30 border-l-amber-500 border-amber-900/60 shadow-amber-900/10"
              }`}
            >
              <div className="flex justify-between items-start gap-2">
                <span className={`font-bold uppercase text-[10px] tracking-wider mb-1 block ${insight.type === "warning" ? "text-red-400" : "text-amber-400"}`}>
                  {insight.type === "warning" ? "Watch out" : "Act now"}
                </span>
                <div className="flex items-center gap-2">
                  <InsightFeedback vote={votes[insight.id]} onVote={(v) => voteOnInsight(insight, v)} />
                  <button onClick={() => dismissInsight(insight.id)} aria-label="Dismiss" className="text-neutral-400 hover:text-neutral-200">✕</button>
                </div>
              </div>
              <p className={`font-medium ${insight.type === "warning" ? "text-red-100" : "text-amber-50"}`}>{insight.text}</p>
            </div>
          ))}
        </div>
      )}

      {/* Main Split: Transcript (Left) & Copilot (Right) */}
      <div className="flex flex-1 flex-col md:flex-row gap-6 min-h-0">
        
        {/* Transcript Section */}
        <div className="flex-1 flex flex-col min-w-0 md:min-w-[300px] border border-neutral-800 rounded-xl bg-neutral-900/30 overflow-hidden">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between p-3 border-b border-neutral-800 bg-neutral-900 gap-3">
            <h3 className="font-semibold text-neutral-300">Live Transcript</h3>
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs text-neutral-400 flex items-center gap-2">
                Speaker 0 is:
                <select 
                  value={speaker0Is} 
                  onChange={(e) => setSpeaker0Is(e.target.value as SpeakerMapping)}
                  disabled={captureMode === 'two-channel'}
                  title={captureMode === 'two-channel' ? "Your mic and the shared tab are recorded separately, so speakers are labeled automatically." : undefined}
                  className="bg-neutral-800 border-none rounded px-2 py-1 text-xs text-neutral-200 outline-none disabled:opacity-50"
                >
                  <option value="me">Me</option>
                  <option value="them">Them</option>
                </select>
              </label>
              <div className="flex gap-2 items-center">
                <CoachOverlay
                  insights={insights}
                  dealSheet={dealSheet}
                  walkAway={walkAway}
                  walkAwayCondition={setup?.walkAwayCondition ?? ""}
                  lines={spokenLines}
                />
                <button 
                  onClick={isListening ? stopListening : startListening}
                  disabled={!isListening && (starting || audioStatus === 'requesting')}
                  className={`px-3 py-1 rounded text-xs font-bold uppercase transition-colors disabled:opacity-60 disabled:cursor-wait ${
                    isListening 
                      ? "bg-red-500/20 text-red-500 hover:bg-red-500/30" 
                      : "bg-green-500/20 text-green-500 hover:bg-green-500/30"
                  }`}
                >
                  {isListening ? "Stop Listening" : starting || audioStatus === 'requesting' ? "Starting…" : "Start Listening"}
                </button>
              </div>
            </div>
          </div>
          
          <SpeakerNames voices={voices} names={speakerNames} contacts={contacts} lastSaid={lastSaid} reads={readsByVoice} onChange={renameVoice} />

          <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar relative">
            {transcript.length === 0 && (
              <p className="text-neutral-600 text-sm italic text-center mt-10">Start listening to transcribe audio...</p>
            )}
            {transcript.map((seg) => {
              const isMe = toSpeaker(seg.speakerId) === "us";
              const mapped = labelOf(seg);
              
              return (
                <div key={seg.id} className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}>
                  <span className="text-[10px] text-neutral-500 mb-0.5">{mapped}</span>
                  <div className={`p-2.5 rounded-lg max-w-[85%] text-sm ${
                    isMe ? "bg-indigo-900/40 text-indigo-100" : "bg-neutral-800 text-neutral-200"
                  }`}>
                    {seg.text}
                  </div>
                </div>
              );
            })}
            {Object.entries(interim).map(([speakerId, text]) => {
              const isMe = toSpeaker(Number(speakerId)) === "us";
              return (
                <div key={`interim-${speakerId}`} className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}>
                  <div className="p-2.5 rounded-lg max-w-[85%] text-sm italic text-neutral-500 border border-dashed border-neutral-800">
                    {text}
                  </div>
                </div>
              );
            })}
          </div>
          
          {captureNotice && (
            <div role="status" className="flex items-start justify-between gap-2 border-t border-amber-900/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
              <span>{captureNotice}</span>
              <button onClick={() => setCaptureNotice(null)} aria-label="Dismiss" className="text-amber-400 hover:text-amber-200">✕</button>
            </div>
          )}
          <TalkTimeCoach lines={spokenLines} />
          <div className="p-2 border-t border-neutral-800 text-center text-xs text-neutral-500 bg-neutral-900/50 flex items-center justify-center gap-4">
            {audioStatus === 'requesting' && <span className="text-amber-500 font-bold">Requesting permissions...</span>}
            {audioStatus === 'active' && (
              <span className="text-red-500 font-bold flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse"></span>
                {captureMode === 'two-channel' ? "Live: your mic and the call, recorded separately" : "Live: microphone only"}
              </span>
            )}
            {audioStatus === 'reconnecting' && <span className="text-amber-500 font-bold">Reconnecting to transcription. Audio is being kept and will catch up.</span>}
            {(audioStatus === 'idle' || audioStatus === 'stopped') && <span>{!consentGranted ? "You'll confirm consent when you start" : "Microphone off"}</span>}
            <MeetingCost meetingId={meetingId} audioChannelSeconds={audioChannelSeconds} refreshKey={analysisCount} />
          </div>
        </div>

        {/* Copilot Insights & Commitments */}
        <div className="flex-1 flex flex-col min-w-0 md:min-w-[300px] gap-4 min-h-0">
          
          {/* Pause Tier Insights */}
          <div className="flex-1 border border-indigo-900/30 rounded-xl bg-indigo-950/10 overflow-y-auto custom-scrollbar p-4 relative">
            <h3 className="font-semibold text-indigo-300 mb-3 sticky top-0 bg-neutral-950/80 backdrop-blur pb-2 z-10 flex items-baseline justify-between gap-2">
              Tactical Coaching
              {heldCount > 0 && (
                <span className="text-[11px] font-normal text-indigo-400/70">
                  {heldCount} tip{heldCount === 1 ? "" : "s"} waiting for a pause
                </span>
              )}
            </h3>
            
            {pauseInsights.length === 0 && queryInsights.length === 0 && (
              <p className="text-neutral-600 text-sm italic">No tactical suggestions yet.</p>
            )}
            
            <div className="space-y-3">
              {pauseInsights.map(insight => (
                <div key={insight.id} className="bg-indigo-900/20 border border-indigo-800/50 rounded p-3 relative group animate-in fade-in slide-in-from-right-4 duration-300">
                  <button onClick={() => dismissInsight(insight.id)} aria-label="Dismiss" className="absolute top-2 right-2 text-indigo-500 hover:text-indigo-300 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity">✕</button>
                  <span className="text-[10px] font-bold uppercase text-indigo-400 tracking-wider mb-1 block">{insight.type}</span>
                  <p className="text-sm text-indigo-100">{insight.text}</p>
                  <div className="mt-1.5 flex justify-end">
                    <InsightFeedback vote={votes[insight.id]} onVote={(v) => voteOnInsight(insight, v)} />
                  </div>
                </div>
              ))}
            </div>

            {/* Query Tier: questions to ask when there's a chance, shown quietly */}
            {queryInsights.length > 0 && (
              <div className="mt-4">
                <h4 className="text-[10px] font-bold uppercase text-indigo-400/70 tracking-wider mb-1.5">Ask them</h4>
                <ul className="space-y-1.5">
                  {queryInsights.map(insight => (
                    <li key={insight.id} className="group flex items-start gap-2 text-sm text-indigo-200/80">
                      <span aria-hidden className="text-indigo-500">?</span>
                      <span className="flex-1">{insight.text}</span>
                      <InsightFeedback vote={votes[insight.id]} onVote={(v) => voteOnInsight(insight, v)} />
                      <button onClick={() => dismissInsight(insight.id)} aria-label="Dismiss" className="text-indigo-500 hover:text-indigo-300 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity">✕</button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <DeepRead transcript={transcript.map(transcriptLine).join("\n")} isListening={isListening} dealSheet={dealSheet} concessions={concessions} people={peopleForRecap()} />

          <DealSheet terms={dealSheet} concessions={concessions} nameOfVoice={nameOfVoice} />

          {/* Commitment Log */}
          <div className="h-1/4 min-h-[120px] border border-emerald-900/30 rounded-xl bg-emerald-950/10 flex flex-col overflow-hidden">
            <h3 className="font-semibold text-emerald-400 p-3 border-b border-emerald-900/30 bg-emerald-950/20">Commitment Log</h3>
            <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar">
              {commitments.length === 0 ? (
                <p className="text-neutral-600 text-sm italic">No commitments detected.</p>
              ) : (
                <table className="w-full text-sm">
                  <tbody>
                    {commitments.map((c) => (
                      <tr key={c.id} className="border-b border-emerald-900/20 last:border-0">
                        <td className="py-2 w-8 text-center">
                          <input type="checkbox" checked={c.confirmed} onChange={() => toggleCommitment(c.id)} className="accent-emerald-500" />
                        </td>
                        <td className="py-2 px-2 text-emerald-200">
                          <span className="text-emerald-500 font-bold mr-2 uppercase text-[10px]">{c.speaker === "us" ? "We said:" : `${nameOfVoice(c.speakerVoice) ?? "They"} said:`}</span>
                          <span className={c.confirmed ? "line-through opacity-50" : ""}>{c.text}</span>
                          {c.quoteVerified === false && (
                            <span className="ml-2 text-[10px] uppercase text-amber-500" title="The coach's wording couldn't be matched to the transcript. Check it before relying on it.">check wording</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Controls */}
      <div className="shrink-0 mt-4 flex flex-col md:flex-row gap-4 h-auto md:h-32">
        <div className="flex-1 bg-neutral-900 border border-neutral-800 rounded-xl p-4 flex flex-col min-h-[120px]">
          <form onSubmit={handleQuery} className="flex gap-2">
            <input 
              type="text" 
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Ask anything about this negotiation..."
              className="flex-1 bg-neutral-950 border border-neutral-700 rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500 transition-colors"
            />
            <button type="submit" disabled={isQuerying || !query.trim()} className="bg-neutral-800 hover:bg-neutral-700 text-white px-4 py-2 rounded text-sm disabled:opacity-50">
              {isQuerying ? "Asking..." : "Ask"}
            </button>
          </form>
          <div className="flex-1 mt-3 overflow-y-auto text-sm text-neutral-300 custom-scrollbar">
            {queryError ? (
              <div role="alert" className="text-amber-300">{queryError}</div>
            ) : queryResponse ? (
              <div className="animate-in fade-in text-indigo-200">{queryResponse}</div>
            ) : (
              <span className="text-neutral-600 italic">Query responses will appear here...</span>
            )}
          </div>
        </div>
        
        <button 
          onClick={handleEndMeeting}
          disabled={ending}
          className="w-48 bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white rounded-xl font-bold transition-colors flex items-center justify-center text-center shadow-lg shadow-rose-900/20"
        >
          {ending ? "Ending…" : <>End Meeting &<br/>Generate Recap</>}
        </button>
      </div>

    </div>
  );
}
