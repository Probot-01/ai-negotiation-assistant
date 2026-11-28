/**
 * Speech-to-text languages offered per meeting. Pure module: safe on the server and in the browser.
 *
 * Single-language options use Deepgram nova-2. "multi" (Hindi and English mixed in one
 * conversation) needs nova-3, the only Deepgram model that switches languages mid-sentence.
 */
export const TRANSCRIPTION_LANGUAGES = [
  { code: "en-IN", label: "English (India)" },
  { code: "en-US", label: "English (US)" },
  { code: "en-GB", label: "English (UK)" },
  { code: "hi", label: "Hindi" },
  { code: "multi", label: "Hindi and English mixed (Hinglish)" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
] as const;

export type TranscriptionLanguage = (typeof TRANSCRIPTION_LANGUAGES)[number]["code"];

export const LANGUAGE_CODES = TRANSCRIPTION_LANGUAGES.map((l) => l.code) as [TranscriptionLanguage, ...TranscriptionLanguage[]];

export const DEFAULT_LANGUAGE: TranscriptionLanguage = "en-IN";

/** localStorage key for the language picked last time, used as the default for new meetings. */
export const LANGUAGE_STORAGE_KEY = "negoiq:transcriptionLanguage";

export function isTranscriptionLanguage(value: unknown): value is TranscriptionLanguage {
  return typeof value === "string" && (LANGUAGE_CODES as readonly string[]).includes(value);
}

export function languageLabel(code: TranscriptionLanguage): string {
  return TRANSCRIPTION_LANGUAGES.find((l) => l.code === code)?.label ?? code;
}

/** The Deepgram model and language parameters for a language choice. */
export function deepgramLanguageParams(language: TranscriptionLanguage = DEFAULT_LANGUAGE): { model: string; language: string } {
  return language === "multi" ? { model: "nova-3", language: "multi" } : { model: "nova-2", language };
}

/** The saved default language, or en-IN when nothing is saved or storage is blocked. */
export function loadDefaultLanguage(): TranscriptionLanguage {
  try {
    const saved = typeof window !== "undefined" ? window.localStorage.getItem(LANGUAGE_STORAGE_KEY) : null;
    return isTranscriptionLanguage(saved) ? saved : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

export function saveDefaultLanguage(language: TranscriptionLanguage): void {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Private window or blocked storage: the choice still applies to this meeting.
  }
}
