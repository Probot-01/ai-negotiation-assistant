"use client";

import React, { useState, useRef, useEffect } from "react";
import { useMeeting } from "@/lib/context/MeetingContext";
import type { LiveInsight } from "@/types/insight";
import type { Commitment } from "@/types/commitment";
import { useRouter } from "next/navigation";
import { AudioCapture } from "@/lib/audio/audioCapture";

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
  
  const [isListening, setIsListening] = useState(false);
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

  const captureRef = useRef<AudioCapture | null>(null);
  const isFirstCallRef = useRef(true);
  const [audioStatus, setAudioStatus] = useState<string>('idle');

  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (rateLimitCountdown > 0) {
      timer = setInterval(() => {
        setRateLimitCountdown(prev => prev - 1);
      }, 1000);
    }
    return () => clearInterval(timer);
  }, [rateLimitCountdown]);

  const startListening = async () => {
    if (!consentGranted) {
      alert('Please confirm all participants consent to recording.')
      return
    }
    
    captureRef.current = new AudioCapture()
    
    await captureRef.current.start({
      deepgramApiKey: process.env.NEXT_PUBLIC_DEEPGRAM_API_KEY!,
      
      onTranscript: (text, speakerNum, isFinal) => {
        if (isFinal) {
          // Add to transcript display
          setTranscript(prev => {
            const last = prev[prev.length - 1];
            if (last && last.speakerId === speakerNum) {
              return [
                ...prev.slice(0, -1),
                { ...last, text: last.text + ' ' + text.trim() }
              ];
            }
            return [...prev, {
              id: Math.random().toString(36).substring(7),
              speakerId: speakerNum,
              text: text.trim(),
              isFinal: true
            }];
          });
          
          // Send to analyze API
          const resolvedSpeaker = (speakerNum === 0) === (speaker0Is === "me") ? 'us' : 'them';
          fetch('/api/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              meetingId,
              newTranscriptSegment: { speaker: resolvedSpeaker, text: text.trim() },
              isFirstCall: isFirstCallRef.current
            })
          })
          .then(async r => {
            if (r.status === 429) {
              setRateLimitCountdown(20);
              throw new Error("Rate limit exceeded");
            }
            return r.json();
          })
          .then(data => {
            console.log('[Analyze] Response:', data)
            if (data.insights?.length) {
              const newInsights: InsightWithFade[] = data.insights.map((i: LiveInsight) => ({ ...i, faded: false }));
              setInsights(prev => [...newInsights, ...prev].slice(0, 10));
              newInsights.forEach(ins => {
                if (ins.tier === "pause") {
                  setTimeout(() => {
                    setInsights(current => current.map(c => c.id === ins.id ? { ...c, faded: true } : c));
                  }, 180000);
                }
              });
            }
            if (data.commitments?.length) setCommitments(data.commitments);
            isFirstCallRef.current = false;
          })
          .catch(err => console.error('[Analyze] Error:', err))
        }
      },
      
      onError: (error) => {
        alert(error)
        setIsListening(false)
      },
      
      onStatusChange: (status) => {
        setAudioStatus(status)
        setIsListening(status === 'active')
      }
    })
  }

  const stopListening = () => {
    captureRef.current?.stop()
    setIsListening(false)
  }

  const handleQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || !meetingId) return;

    setIsQuerying(true);
    try {
      const currentTranscript = transcript.map(s => {
        const mapped = s.speakerId === 0 ? (speaker0Is === "me" ? "Me" : "Counterparty") : (speaker0Is === "me" ? "Counterparty" : "Me");
        return `${mapped}: ${s.text}`;
      }).join('\n');

      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meetingId, question: query, transcript: currentTranscript })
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

  const handleEndMeeting = () => {
    const fullTranscript = transcript.map(s => {
      const mapped = s.speakerId === 0 ? (speaker0Is === "me" ? "Me" : "Counterparty") : (speaker0Is === "me" ? "Counterparty" : "Me");
      return `${mapped}: ${s.text}`;
    }).join("\n");
    
    console.log('[Meeting] Saving transcript, length:', fullTranscript.length);
    console.log('[Meeting] Transcript preview:', fullTranscript.substring(0, 200));

    if (!fullTranscript || fullTranscript.trim().length < 10) {
      alert('No transcript recorded yet. Please record some of the meeting before ending.');
      return;
    }

    setRecapData(fullTranscript, commitments);
    
    stopListening();
    router.push("/recap"); 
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
                  onClick={isListening ? stopListening : startListening}
                  disabled={!consentGranted && !isListening}
                  className={`px-3 py-1 rounded text-xs font-bold uppercase transition-colors ${
                    isListening 
                      ? "bg-red-500/20 text-red-500 hover:bg-red-500/30" 
                      : (consentGranted ? "bg-green-500/20 text-green-500 hover:bg-green-500/30" : "bg-neutral-800 text-neutral-600 cursor-not-allowed")
                  }`}
                >
                  {isListening ? "Stop Listening" : "Start Listening"}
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
          
          <div className="p-2 border-t border-neutral-800 text-center text-xs text-neutral-500 bg-neutral-900/50 flex items-center justify-center gap-4">
            {audioStatus === 'requesting' && <span className="text-amber-500 font-bold">Requesting permissions...</span>}
            {audioStatus === 'active' && <span className="text-red-500 font-bold flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-red-500 animate-pulse"></span> Live — capturing both sides</span>}
            {(audioStatus === 'idle' || audioStatus === 'stopped') && <span>{!consentGranted ? "Check consent box to start" : "Microphone off"}</span>}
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
          onClick={handleEndMeeting}
          className="w-48 bg-rose-600 hover:bg-rose-500 text-white rounded-xl font-bold transition-colors flex items-center justify-center text-center shadow-lg shadow-rose-900/20"
        >
          End Meeting &<br/>Generate Recap
        </button>
      </div>

    </div>
  );
}
