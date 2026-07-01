"use client";

import React, { useState, useRef, useEffect } from "react";
import { useMeeting } from "@/lib/context/MeetingContext";
import type { LiveInsight } from "@/types/insight";
import type { Commitment } from "@/types/commitment";
import { useRouter } from "next/navigation";

type SpeakerMapping = "me" | "them"; // 'me' == 'us' in API
type InsightWithFade = LiveInsight & { faded?: boolean };

interface TranscriptSegment {
  id: string;
  speakerId: number;
  text: string;
  isFinal: boolean;
}

export function LiveMonitorPanel() {
  const { meetingId, setRecapData } = useMeeting();
  const router = useRouter();
  
  const [isRecording, setIsRecording] = useState(false);
  const [speaker0Is, setSpeaker0Is] = useState<SpeakerMapping>("me");
  
  const [consentGranted, setConsentGranted] = useState(false);
  const [rateLimitCountdown, setRateLimitCountdown] = useState(0);
  
  const [transcript, setTranscript] = useState<TranscriptSegment[]>([]);
  const [wordCountSinceAnalyze, setWordCountSinceAnalyze] = useState(0);
  
  const [insights, setInsights] = useState<InsightWithFade[]>([]);
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  
  const [query, setQuery] = useState("");
  const [queryResponse, setQueryResponse] = useState<string | null>(null);
  const [isQuerying, setIsQuerying] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const isFirstCallRef = useRef(true);

  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (rateLimitCountdown > 0) {
      timer = setInterval(() => {
        setRateLimitCountdown(prev => prev - 1);
      }, 1000);
    }
    return () => clearInterval(timer);
  }, [rateLimitCountdown]);

  // Deepgram connection
  const startRecording = async () => {
    try {
      const tokenRes = await fetch("/api/deepgram/token");
      const { key } = await tokenRes.json();
      if (!key) throw new Error("No Deepgram key");

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream, { mimeType: "audio/webm" });
      mediaRecorderRef.current = mediaRecorder;

      const ws = new WebSocket("wss://api.deepgram.com/v1/listen?model=nova-2&diarize=true&smart_format=true", ["token", key]);
      socketRef.current = ws;

      ws.onopen = () => {
        setIsRecording(true);
        mediaRecorder.addEventListener("dataavailable", (e) => {
          if (e.data.size > 0 && ws.readyState === 1) {
            ws.send(e.data);
          }
        });
        mediaRecorder.start(250);
      };

      ws.onmessage = (message) => {
        const received = JSON.parse(message.data);
        const transcriptText = received.channel?.alternatives[0]?.transcript;
        if (transcriptText && received.is_final) {
          // Simplification: taking the speaker of the first word
          const words = received.channel.alternatives[0].words;
          const speakerId = words && words.length > 0 ? words[0].speaker : 0;
          
          const newSeg: TranscriptSegment = {
            id: received.metadata.request_id,
            speakerId,
            text: transcriptText,
            isFinal: true
          };

          setTranscript(prev => [...prev, newSeg]);
          
          const wordsCount = transcriptText.split(" ").length;
          setWordCountSinceAnalyze(prev => {
            const nextCount = prev + wordsCount;
            if (nextCount >= 50) {
              triggerAnalysis(newSeg.speakerId, transcriptText);
              return 0; // reset
            }
            return nextCount;
          });
        }
      };

      ws.onclose = () => setIsRecording(false);
    } catch (err) {
      console.error("Microphone/Deepgram error:", err);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current.stream.getTracks().forEach(track => track.stop());
    }
    if (socketRef.current) {
      socketRef.current.close();
    }
    setIsRecording(false);
  };

  const triggerAnalysis = async (lastSpeakerId: number, lastText: string) => {
    if (!meetingId) return;

    const mappedSpeaker = lastSpeakerId === 0 
      ? (speaker0Is === "me" ? "us" : "them")
      : (speaker0Is === "me" ? "them" : "us");

    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingId,
          newTranscriptSegment: { speaker: mappedSpeaker, text: lastText },
          isFirstCall: isFirstCallRef.current
        })
      });
      
      if (res.status === 429) {
        setRateLimitCountdown(20);
        return;
      }
      
      isFirstCallRef.current = false;

      if (res.ok) {
        const data = await res.json();
        if (data.insights) {
          // Add new insights, setting a timeout for 'pause' tier to fade
          const newInsights: InsightWithFade[] = data.insights.map((i: LiveInsight) => ({ ...i, faded: false }));
          setInsights(prev => {
            // keep existing + new
            const merged = [...newInsights, ...prev];
            return merged.slice(0, 10); // keep last 10 max
          });

          // Set fade timers for pause insights
          newInsights.forEach(ins => {
            if (ins.tier === "pause") {
              setTimeout(() => {
                setInsights(current => current.map(c => c.id === ins.id ? { ...c, faded: true } : c));
              }, 180000); // 3 minutes
            }
          });
        }
        if (data.commitments) {
          setCommitments(data.commitments);
        }
      }
    } catch (err) {
      console.error("Analyze error:", err);
    }
  };

  const handleQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || !meetingId) return;

    setIsQuerying(true);
    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meetingId, query })
      });
      const data = await res.json();
      setQueryResponse(data.answer);
    } catch (err) {
      console.error("Query error:", err);
    } finally {
      setIsQuerying(false);
    }
  };

  const dismissInsight = (id: string) => {
    setInsights(prev => prev.filter(i => i.id !== id));
  };

  const toggleCommitment = (id: string) => {
    setCommitments(prev => prev.map(c => c.id === id ? { ...c, confirmed: !c.confirmed } : c));
  };

  if (!meetingId) {
    return <div className="flex-1 flex items-center justify-center text-neutral-500 p-6">No meeting context.</div>;
  }

  const interruptInsights = insights.filter(i => i.tier === "interrupt" && !i.faded);
  const pauseInsights = insights.filter(i => i.tier === "pause" && !i.faded);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      
      {/* Top Banner for Interrupt Tier */}
      {interruptInsights.length > 0 && (
        <div className="flex flex-col gap-2 mb-4 shrink-0">
          {interruptInsights.map(insight => (
            <div key={insight.id} className="relative bg-red-950/40 border-l-4 border-l-red-500 border-t border-r border-b border-red-900 rounded-r-lg p-4 shadow-lg shadow-red-900/20">
              <div className="flex justify-between items-start">
                <span className="text-red-400 font-bold uppercase text-xs tracking-wider mb-1 block">Critical Alert</span>
                <button onClick={() => dismissInsight(insight.id)} className="text-red-500 hover:text-red-300">✕</button>
              </div>
              <p className="text-red-100 font-medium">{insight.text}</p>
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
            <div className="flex items-center gap-3">
              <label className="text-xs text-neutral-400 flex items-center gap-2">
                Speaker 0 is:
                <select 
                  value={speaker0Is} 
                  onChange={(e) => setSpeaker0Is(e.target.value as SpeakerMapping)}
                  className="bg-neutral-800 border-none rounded px-2 py-1 text-xs text-neutral-200 outline-none"
                >
                  <option value="me">Me</option>
                  <option value="them">Them</option>
                </select>
              </label>
              <div className="flex flex-col gap-2 items-end">
                <label className="text-xs text-neutral-400 flex items-center gap-2 cursor-pointer bg-neutral-800/50 p-1.5 rounded">
                  <input type="checkbox" checked={consentGranted} onChange={e => setConsentGranted(e.target.checked)} className="accent-rose-500" />
                  <span className="max-w-[200px] leading-tight" title="This meeting will be recorded and analyzed by AI. Ensure all participants are aware and have consented, in line with your local recording laws.">
                    Confirm all participants consent to recording
                  </span>
                </label>
                <button 
                  onClick={isRecording ? stopRecording : startRecording}
                  disabled={!consentGranted && !isRecording}
                  className={`px-3 py-1 rounded text-xs font-bold uppercase transition-colors ${
                    isRecording 
                      ? "bg-red-500/20 text-red-500 hover:bg-red-500/30" 
                      : (consentGranted ? "bg-green-500/20 text-green-500 hover:bg-green-500/30" : "bg-neutral-800 text-neutral-600 cursor-not-allowed")
                  }`}
                >
                  {isRecording ? "Stop Listening" : "Start Listening"}
                </button>
              </div>
            </div>
          </div>
          
          <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar relative">
            {transcript.length === 0 && (
              <p className="text-neutral-600 text-sm italic text-center mt-10">Start listening to transcribe audio...</p>
            )}
            {transcript.map((seg) => {
              const mapped = seg.speakerId === 0 
                ? (speaker0Is === "me" ? "Me" : "Counterparty")
                : (speaker0Is === "me" ? "Counterparty" : "Me");
              const isMe = mapped === "Me";
              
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
          </div>
          
          <div className="p-2 border-t border-neutral-800 text-center text-xs text-neutral-500 bg-neutral-900/50">
            {isRecording 
              ? (rateLimitCountdown > 0 ? <span className="text-amber-500 font-bold">Analyze again in {rateLimitCountdown}s...</span> : (wordCountSinceAnalyze < 50 ? "Keep talking — more context needed to analyze..." : "Ready to analyze..."))
              : (!consentGranted ? "Check consent box to start" : "Microphone off")}
          </div>
        </div>

        {/* Copilot Insights & Commitments */}
        <div className="flex-1 flex flex-col min-w-0 md:min-w-[300px] gap-4 min-h-0">
          
          {/* Pause Tier Insights */}
          <div className="flex-1 border border-indigo-900/30 rounded-xl bg-indigo-950/10 overflow-y-auto custom-scrollbar p-4 relative">
            <h3 className="font-semibold text-indigo-300 mb-3 sticky top-0 bg-neutral-950/80 backdrop-blur pb-2 z-10">Tactical Coaching</h3>
            
            {pauseInsights.length === 0 && (
              <p className="text-neutral-600 text-sm italic">No tactical suggestions yet.</p>
            )}
            
            <div className="space-y-3">
              {pauseInsights.map(insight => (
                <div key={insight.id} className="bg-indigo-900/20 border border-indigo-800/50 rounded p-3 relative group animate-in fade-in slide-in-from-right-4 duration-300">
                  <button onClick={() => dismissInsight(insight.id)} className="absolute top-2 right-2 text-indigo-500 hover:text-indigo-300 opacity-0 group-hover:opacity-100 transition-opacity">✕</button>
                  <span className="text-[10px] font-bold uppercase text-indigo-400 tracking-wider mb-1 block">{insight.type}</span>
                  <p className="text-sm text-indigo-100">{insight.text}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Commitment Log */}
          <div className="h-1/3 min-h-[150px] border border-emerald-900/30 rounded-xl bg-emerald-950/10 flex flex-col overflow-hidden">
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
                          <span className="text-emerald-500 font-bold mr-2 uppercase text-[10px]">{c.speaker === "us" ? "We said:" : "They said:"}</span>
                          <span className={c.confirmed ? "line-through opacity-50" : ""}>{c.text}</span>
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
            {queryResponse ? (
              <div className="animate-in fade-in text-indigo-200">{queryResponse}</div>
            ) : (
              <span className="text-neutral-600 italic">Query responses will appear here...</span>
            )}
          </div>
        </div>
        
        <button 
          onClick={() => { 
            stopRecording(); 
            // Assemble full transcript
            const fullTranscript = transcript.map(s => {
              const mapped = s.speakerId === 0 ? (speaker0Is === "me" ? "Me" : "Counterparty") : (speaker0Is === "me" ? "Counterparty" : "Me");
              return `${mapped}: ${s.text}`;
            }).join("\n");
            
            setRecapData(fullTranscript, commitments);
            router.push("/recap"); 
          }}
          className="w-48 bg-rose-600 hover:bg-rose-500 text-white rounded-xl font-bold transition-colors flex items-center justify-center text-center shadow-lg shadow-rose-900/20"
        >
          End Meeting &<br/>Generate Recap
        </button>
      </div>

    </div>
  );
}
