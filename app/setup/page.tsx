"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMeeting } from "@/lib/context/MeetingContext";
import type { MeetingSetup } from "@/types/meeting";

type FieldName = keyof Omit<MeetingSetup, "priorities">;

/** The only fields needed to start; everything else improves the brief but is optional. */
const REQUIRED: { name: FieldName; message: string }[] = [
  { name: "userGoal", message: "Enter what you want out of this meeting." },
  { name: "counterpartyCompany", message: "Enter who you're negotiating with." },
];

const ACCEPTED_EXTENSIONS = [".pdf", ".docx", ".txt"];

const inputClass =
  "w-full bg-neutral-950 border border-neutral-800 rounded-lg px-4 py-2.5 text-white placeholder:text-neutral-600 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all aria-[invalid=true]:border-red-500";

function Field({
  label,
  name,
  required,
  hint,
  error,
  children,
}: {
  label: string;
  name: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: (props: { id: string; "aria-invalid"?: boolean; "aria-describedby"?: string; "aria-required"?: boolean }) => React.ReactNode;
}) {
  const id = `field-${name}`;
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="flex items-baseline justify-between gap-2 text-sm font-medium text-neutral-300">
        {label}
        {!required && <span className="text-xs font-normal text-neutral-500">Optional</span>}
      </label>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy, "aria-required": required || undefined })}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-xs text-neutral-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

export default function SetupPage() {
  const router = useRouter();
  const { setMeetingData } = useMeeting();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [uploadProgress, setUploadProgress] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  /** Set when some uploads failed: the meeting is ready but we wait for the user before leaving. */
  const [pendingMeetingId, setPendingMeetingId] = useState<string | null>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    // Other pages redirect here with ?error=missing_data when there's no meeting yet.
    if (new URLSearchParams(window.location.search).get("error") === "missing_data") {
      setNotice("Set up a meeting first. The live meeting and rehearsal screens need a goal and a counterparty.");
    }
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (errors[name as FieldName] && value.trim()) {
      setErrors((prev) => ({ ...prev, [name]: undefined }));
    }
  };

  const handlePriorityChange = (index: number, value: string) => {
    setFormData((prev) => {
      const newPriorities = [...prev.priorities] as [string, string, string];
      newPriorities[index] = value;
      return { ...prev, priorities: newPriorities };
    });
  };

  const addFiles = (incoming: File[]) => {
    const accepted = incoming.filter((f) => ACCEPTED_EXTENSIONS.some((ext) => f.name.toLowerCase().endsWith(ext)));
    const rejected = incoming.length - accepted.length;
    // Append so the user can pick files in several rounds; skip exact duplicates.
    setFiles((prev) => [...prev, ...accepted.filter((f) => !prev.some((p) => p.name === f.name && p.size === f.size))]);
    setNotice(rejected > 0 ? `${rejected} file${rejected > 1 ? "s were" : " was"} skipped: only PDF, DOCX and TXT are supported.` : null);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) addFiles(Array.from(e.target.files));
    e.target.value = "";
  };

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const processFile = async (file: File, meetingId: string): Promise<boolean> => {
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
      
      setUploadProgress((prev) => ({ ...prev, [file.name]: "Complete" }));
      return true;
    } catch (err) {
      setUploadProgress((prev) => ({ ...prev, [file.name]: "Failed" }));
      console.error(err);
      return false;
    }
  };

  const goToMeeting = (meetingId: string) => {
    const trimmed: MeetingSetup = {
      ...formData,
      priorities: formData.priorities.map((p) => p.trim()) as [string, string, string],
    };
    setMeetingData(meetingId, trimmed);
    router.push("/meeting");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const nextErrors: Partial<Record<FieldName, string>> = {};
    for (const { name, message } of REQUIRED) {
      if (!String(formData[name] ?? "").trim()) nextErrors[name] = message;
    }
    setErrors(nextErrors);
    const firstInvalid = REQUIRED.find((r) => nextErrors[r.name]);
    if (firstInvalid) {
      document.getElementById(`field-${firstInvalid.name}`)?.focus();
      return;
    }

    setIsSubmitting(true);
    setPendingMeetingId(null);
    
    const meetingId = crypto.randomUUID();
    
    // Process all files in parallel
    const results = files.length > 0 ? await Promise.all(files.map(file => processFile(file, meetingId))) : [];
    
    if (results.some((ok) => !ok)) {
      // Don't silently drop documents the user expects the brief to use.
      setIsSubmitting(false);
      setPendingMeetingId(meetingId);
      setTimeout(() => errorSummaryRef.current?.focus(), 0);
      return;
    }

    goToMeeting(meetingId);
  };

  const failedCount = files.filter((f) => uploadProgress[f.name] === "Failed").length;

  return (
    <main className="min-h-screen bg-neutral-950 text-neutral-100 px-4 py-8 sm:p-8 flex justify-center selection:bg-indigo-500/30">
      <div className="w-full max-w-6xl">
        <div className="mb-8 space-y-2">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">Meeting Setup</h1>
          <p className="text-neutral-400">
            Only your goal and the counterparty are required. Everything else sharpens the research and strategy brief.
          </p>
        </div>

        {notice && (
          <div role="status" className="mb-6 rounded-lg border border-amber-700/60 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
            {notice}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-8">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-10">
            {/* LEFT COLUMN */}
            <fieldset className="space-y-6 bg-neutral-900/50 p-4 sm:p-6 rounded-2xl border border-neutral-800">
              <legend className="sr-only">Your side</legend>
              <h2 className="text-xl font-semibold text-indigo-400 flex items-center gap-2" aria-hidden="true">
                <span className="h-2 w-2 rounded-full bg-indigo-500"></span>
                Your Side
              </h2>

              <Field label="Main goal" name="userGoal" required error={errors.userGoal}>
                {(a) => (
                  <textarea {...a} name="userGoal" value={formData.userGoal} onChange={handleChange} rows={2} placeholder="e.g. Close a 12-month SaaS contract at $4,000/month" className={`${inputClass} resize-none`} />
                )}
              </Field>

              <Field label="Walk-away point" name="walkAwayCondition" hint="Recommended: the live coach warns you if the deal approaches this.">
                {(a) => (
                  <textarea {...a} name="walkAwayCondition" value={formData.walkAwayCondition} onChange={handleChange} rows={2} placeholder="e.g. Won't go below $2,500/month" className={`${inputClass} resize-none`} />
                )}
              </Field>

              <fieldset className="space-y-3">
                <legend className="flex w-full items-baseline justify-between text-sm font-medium text-neutral-300">
                  Top 3 priorities
                  <span className="text-xs font-normal text-neutral-500">Optional</span>
                </legend>
                {[0, 1, 2].map(i => (
                  <div key={i} className="flex items-center gap-3">
                    <span className="text-neutral-500 font-mono text-sm" aria-hidden="true">{i + 1}.</span>
                    <input aria-label={`Priority ${i + 1}`} value={formData.priorities[i]} onChange={(e) => handlePriorityChange(i, e.target.value)} placeholder={`Priority ${i + 1}`} className={inputClass} />
                  </div>
                ))}
              </fieldset>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Your name" name="userName">
                  {(a) => <input {...a} name="userName" autoComplete="name" value={formData.userName} onChange={handleChange} className={inputClass} />}
                </Field>
                <Field label="Your role" name="userRole">
                  {(a) => <input {...a} name="userRole" autoComplete="organization-title" value={formData.userRole} onChange={handleChange} className={inputClass} />}
                </Field>
              </div>
              <Field label="Your company" name="userCompany">
                {(a) => <input {...a} name="userCompany" autoComplete="organization" value={formData.userCompany} onChange={handleChange} className={inputClass} />}
              </Field>
            </fieldset>

            {/* RIGHT COLUMN */}
            <fieldset className="space-y-6 bg-neutral-900/50 p-4 sm:p-6 rounded-2xl border border-neutral-800">
              <legend className="sr-only">Their side</legend>
              <h2 className="text-xl font-semibold text-rose-400 flex items-center gap-2" aria-hidden="true">
                <span className="h-2 w-2 rounded-full bg-rose-500"></span>
                Their Side
              </h2>

              <Field label="Counterparty company" name="counterpartyCompany" required error={errors.counterpartyCompany}>
                {(a) => <input {...a} name="counterpartyCompany" value={formData.counterpartyCompany} onChange={handleChange} placeholder="e.g. Acme Corp" className={inputClass} />}
              </Field>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Contact name" name="counterpartyContact">
                  {(a) => <input {...a} name="counterpartyContact" value={formData.counterpartyContact} onChange={handleChange} className={inputClass} />}
                </Field>
                <Field label="Contact role" name="counterpartyRole">
                  {(a) => <input {...a} name="counterpartyRole" value={formData.counterpartyRole} onChange={handleChange} className={inputClass} />}
                </Field>
              </div>

              <Field label="Meeting topic or agenda" name="meetingTopic">
                {(a) => <textarea {...a} name="meetingTopic" value={formData.meetingTopic} onChange={handleChange} rows={2} className={`${inputClass} resize-none`} />}
              </Field>

              <Field label="Existing notes" name="existingNotes">
                {(a) => <textarea {...a} name="existingNotes" value={formData.existingNotes} onChange={handleChange} rows={2} placeholder="Previous history, context..." className={`${inputClass} resize-none`} />}
              </Field>

              <div className="space-y-2">
                <span id="upload-label" className="flex items-baseline justify-between text-sm font-medium text-neutral-300">
                  Background documents
                  <span className="text-xs font-normal text-neutral-500">Optional</span>
                </span>
                <label
                  onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    addFiles(Array.from(e.dataTransfer.files));
                  }}
                  className={`flex flex-col items-center justify-center w-full h-32 border-2 border-dashed rounded-xl cursor-pointer transition-all bg-neutral-950 focus-within:ring-2 focus-within:ring-indigo-500 ${isDragging ? "border-indigo-500 bg-indigo-950/20" : "border-neutral-800 hover:bg-neutral-800/50 hover:border-neutral-700"}`}
                >
                  <div className="flex flex-col items-center justify-center pt-5 pb-6 text-neutral-400">
                    <svg className="w-8 h-8 mb-3 text-neutral-500" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 20 16"><path stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 13h3a3 3 0 0 0 0-6h-.025A5.56 5.56 0 0 0 16 6.5 5.5 5.5 0 0 0 5.207 5.021C5.137 5.017 5.071 5 5 5a4 4 0 0 0 0 8h2.167M10 15V6m0 0L8 8m2-2 2 2"/></svg>
                    <p className="mb-2 text-sm"><span className="font-semibold text-white">Click to upload</span> or drag and drop</p>
                    <p className="text-xs">PDF, DOCX, or TXT</p>
                  </div>
                  <input type="file" multiple accept={ACCEPTED_EXTENSIONS.join(",")} aria-labelledby="upload-label" className="sr-only" onChange={handleFileChange} />
                </label>
                
                {files.length > 0 && (
                  <ul className="mt-3 space-y-2 text-sm text-neutral-300 bg-neutral-950 p-4 rounded-lg border border-neutral-800" aria-live="polite">
                    {files.map((f, i) => {
                      const status = uploadProgress[f.name] || "Ready to upload";
                      const tone = status === "Failed" ? "text-red-300 bg-red-400/10" : status === "Complete" ? "text-green-300 bg-green-400/10" : "text-neutral-400 bg-neutral-800";
                      return (
                        <li key={`${f.name}-${f.size}`} className="flex justify-between items-center gap-3">
                          <span className="truncate min-w-0 font-mono text-xs">{f.name}</span>
                          <span className="flex shrink-0 items-center gap-2">
                            <span className={`text-xs px-2 py-1 rounded-md ${tone}`}>
                              {status === "Complete" ? "✓ Uploaded" : status === "Failed" ? "✕ Failed" : status}
                            </span>
                            {!isSubmitting && (
                              <button type="button" onClick={() => removeFile(i)} aria-label={`Remove ${f.name}`} className="rounded px-1.5 text-neutral-500 hover:text-white">
                                ✕
                              </button>
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </fieldset>
          </div>

          {pendingMeetingId && failedCount > 0 && (
            <div ref={errorSummaryRef} tabIndex={-1} role="alert" className="rounded-lg border border-red-800 bg-red-950/30 px-4 py-3 text-sm text-red-200 flex flex-wrap items-center justify-between gap-3">
              <span>
                {failedCount} document{failedCount > 1 ? "s" : ""} couldn&apos;t be uploaded. Remove {failedCount > 1 ? "them" : "it"} and try again, or continue without {failedCount > 1 ? "them" : "it"}.
              </span>
              <button type="button" onClick={() => goToMeeting(pendingMeetingId)} className="rounded-lg border border-red-700 px-3 py-1.5 text-red-100 hover:bg-red-900/40">
                Continue without {failedCount > 1 ? "them" : "it"}
              </button>
            </div>
          )}

          <div className="flex justify-end pt-2">
            <button 
              type="submit" 
              disabled={isSubmitting}
              className="w-full sm:w-auto justify-center px-8 py-3.5 bg-white text-black font-semibold rounded-xl hover:bg-neutral-200 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-3 shadow-lg shadow-white/10"
            >
              {isSubmitting ? (
                <>
                  <svg className="animate-spin h-5 w-5 text-black" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                  {files.length > 0 ? "Uploading documents..." : "Preparing Session..."}
                </>
              ) : (
                "Continue to the brief →"
              )}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}
