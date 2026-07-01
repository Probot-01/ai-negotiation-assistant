"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useMeeting } from "@/lib/context/MeetingContext";
import type { MeetingSetup } from "@/types/meeting";

export default function SetupPage() {
  const router = useRouter();
  const { setMeetingData } = useMeeting();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [uploadProgress, setUploadProgress] = useState<Record<string, string>>({});

  const [formData, setFormData] = useState<MeetingSetup>({
    userCompany: "",
    userName: "",
    userRole: "",
    userGoal: "",
    walkAwayCondition: "",
    priorities: ["", "", ""],
    counterpartyCompany: "",
    counterpartyContact: "",
    counterpartyRole: "",
    meetingTopic: "",
    existingNotes: ""
  });

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handlePriorityChange = (index: number, value: string) => {
    setFormData((prev) => {
      const newPriorities = [...prev.priorities] as [string, string, string];
      newPriorities[index] = value;
      return { ...prev, priorities: newPriorities };
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      // Append files so user can select multiple times
      setFiles((prev) => [...prev, ...Array.from(e.target.files!)]);
    }
  };

  const processFile = async (file: File, meetingId: string) => {
    setUploadProgress((prev) => ({ ...prev, [file.name]: "Extracting text..." }));
    
    try {
      const form = new FormData();
      form.append("file", file);
      
      const extractRes = await fetch("/api/extract-text", {
        method: "POST",
        body: form
      });
      
      if (!extractRes.ok) throw new Error("Extraction failed");
      
      const { text } = await extractRes.json();
      
      setUploadProgress((prev) => ({ ...prev, [file.name]: "Ingesting into knowledge base..." }));
      
      const ingestRes = await fetch("/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingId,
          text,
          sourceType: "upload",
          sourceMetadata: { filename: file.name, type: file.type }
        })
      });
      
      if (!ingestRes.ok) throw new Error("Ingestion failed");
      
      setUploadProgress((prev) => ({ ...prev, [file.name]: "Complete ✓" }));
    } catch (err) {
      setUploadProgress((prev) => ({ ...prev, [file.name]: `Failed ❌` }));
      console.error(err);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    
    const meetingId = crypto.randomUUID();
    
    // Process all files in parallel
    if (files.length > 0) {
      await Promise.all(files.map(file => processFile(file, meetingId)));
    }
    
    // Short delay so user can see "Complete" status before navigation
    setTimeout(() => {
      setMeetingData(meetingId, formData);
      router.push("/meeting");
    }, 500);
  };

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-8 flex justify-center selection:bg-indigo-500/30">
      <div className="w-full max-w-6xl">
        <div className="mb-10 space-y-2">
          <h1 className="text-4xl font-bold tracking-tight text-white">Meeting Setup</h1>
          <p className="text-neutral-400">Define your objectives, identify the counterparty, and upload any background documents to brief the AI before the session.</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-8">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
            {/* LEFT COLUMN */}
            <div className="space-y-6 bg-neutral-900/50 p-6 rounded-2xl border border-neutral-800">
              <h2 className="text-xl font-semibold text-indigo-400 flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-indigo-500 animate-pulse"></span>
                Your Side
              </h2>
              
              <div className="grid grid-cols-2 gap-4">
                <label className="block space-y-1">
                  <span className="text-sm font-medium text-neutral-400">Name</span>
                  <input required name="userName" value={formData.userName} onChange={handleChange} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all" />
                </label>
                <label className="block space-y-1">
                  <span className="text-sm font-medium text-neutral-400">Role</span>
                  <input required name="userRole" value={formData.userRole} onChange={handleChange} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all" />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-sm font-medium text-neutral-400">Company</span>
                <input required name="userCompany" value={formData.userCompany} onChange={handleChange} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all" />
              </label>

              <label className="block space-y-1">
                <span className="text-sm font-medium text-neutral-400">Main Goal</span>
                <textarea required name="userGoal" value={formData.userGoal} onChange={handleChange} rows={2} placeholder="e.g. Close a 12-month SaaS contract at $4,000/month" className="w-full bg-neutral-950 border border-neutral-800 rounded-lg px-4 py-3 text-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all resize-none" />
              </label>

              <label className="block space-y-1">
                <span className="text-sm font-medium text-neutral-400">Walk-Away Condition</span>
                <textarea required name="walkAwayCondition" value={formData.walkAwayCondition} onChange={handleChange} rows={2} placeholder="e.g. Won't go below $2,500/month" className="w-full bg-neutral-950 border border-neutral-800 rounded-lg px-4 py-3 text-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all resize-none" />
              </label>

              <div className="space-y-3">
                <span className="text-sm font-medium text-neutral-400 block">Top 3 Priorities</span>
                {[0, 1, 2].map(i => (
                  <div key={i} className="flex items-center gap-3">
                    <span className="text-neutral-600 font-mono text-sm">{i + 1}.</span>
                    <input required value={formData.priorities[i]} onChange={(e) => handlePriorityChange(i, e.target.value)} placeholder={`Priority ${i + 1}`} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg px-4 py-2 text-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all" />
                  </div>
                ))}
              </div>
            </div>

            {/* RIGHT COLUMN */}
            <div className="space-y-6 bg-neutral-900/50 p-6 rounded-2xl border border-neutral-800">
              <h2 className="text-xl font-semibold text-rose-400 flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse"></span>
                Their Side
              </h2>
              
              <div className="grid grid-cols-2 gap-4">
                <label className="block space-y-1">
                  <span className="text-sm font-medium text-neutral-400">Counterparty Contact</span>
                  <input required name="counterpartyContact" value={formData.counterpartyContact} onChange={handleChange} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-rose-500 focus:border-rose-500 outline-none transition-all" />
                </label>
                <label className="block space-y-1">
                  <span className="text-sm font-medium text-neutral-400">Contact Role</span>
                  <input required name="counterpartyRole" value={formData.counterpartyRole} onChange={handleChange} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-rose-500 focus:border-rose-500 outline-none transition-all" />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-sm font-medium text-neutral-400">Counterparty Company</span>
                <input required name="counterpartyCompany" value={formData.counterpartyCompany} onChange={handleChange} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-rose-500 focus:border-rose-500 outline-none transition-all" />
              </label>

              <label className="block space-y-1">
                <span className="text-sm font-medium text-neutral-400">Meeting Topic / Agenda</span>
                <textarea required name="meetingTopic" value={formData.meetingTopic} onChange={handleChange} rows={2} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg px-4 py-3 text-white focus:ring-2 focus:ring-rose-500 focus:border-rose-500 outline-none transition-all resize-none" />
              </label>

              <label className="block space-y-1">
                <span className="text-sm font-medium text-neutral-400">Existing Notes (Optional)</span>
                <textarea name="existingNotes" value={formData.existingNotes} onChange={handleChange} rows={2} placeholder="Previous history, context..." className="w-full bg-neutral-950 border border-neutral-800 rounded-lg px-4 py-3 text-white focus:ring-2 focus:ring-rose-500 focus:border-rose-500 outline-none transition-all resize-none" />
              </label>

              <div className="space-y-2">
                <span className="text-sm font-medium text-neutral-400 block">Upload Background Documents</span>
                <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-neutral-800 border-dashed rounded-xl cursor-pointer hover:bg-neutral-800/50 hover:border-neutral-700 transition-all bg-neutral-950">
                  <div className="flex flex-col items-center justify-center pt-5 pb-6 text-neutral-400">
                    <svg className="w-8 h-8 mb-3 text-neutral-500" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 20 16"><path stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 13h3a3 3 0 0 0 0-6h-.025A5.56 5.56 0 0 0 16 6.5 5.5 5.5 0 0 0 5.207 5.021C5.137 5.017 5.071 5 5 5a4 4 0 0 0 0 8h2.167M10 15V6m0 0L8 8m2-2 2 2"/></svg>
                    <p className="mb-2 text-sm"><span className="font-semibold text-white">Click to upload</span> or drag and drop</p>
                    <p className="text-xs">PDF, DOCX, or TXT</p>
                  </div>
                  <input type="file" multiple accept=".pdf,.docx,.txt" className="hidden" onChange={handleFileChange} />
                </label>
                
                {files.length > 0 && (
                  <ul className="mt-3 space-y-2 text-sm text-neutral-300 bg-neutral-950 p-4 rounded-lg border border-neutral-800">
                    {files.map((f, i) => (
                      <li key={i} className="flex justify-between items-center">
                        <span className="truncate max-w-[200px] font-mono text-xs">{f.name}</span>
                        <span className={`text-xs px-2 py-1 rounded-md bg-neutral-800 ${uploadProgress[f.name]?.includes('Error') || uploadProgress[f.name]?.includes('Failed') ? 'text-red-400 bg-red-400/10' : uploadProgress[f.name]?.includes('Complete') ? 'text-green-400 bg-green-400/10' : 'text-neutral-400'}`}>
                          {uploadProgress[f.name] || 'Pending'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-4">
            <button 
              type="submit" 
              disabled={isSubmitting}
              className="px-8 py-3.5 bg-white text-black font-semibold rounded-xl hover:bg-neutral-200 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-3 shadow-lg shadow-white/10"
            >
              {isSubmitting ? (
                <>
                  <svg className="animate-spin h-5 w-5 text-black" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                  Preparing Session...
                </>
              ) : (
                "Initialize Meeting Context →"
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
