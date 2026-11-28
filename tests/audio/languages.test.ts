import { afterEach, describe, expect, it, vi } from "vitest";
import { deepgramParams } from "@/lib/audio/audioCapture";
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_STORAGE_KEY,
  deepgramLanguageParams,
  isTranscriptionLanguage,
  loadDefaultLanguage,
  saveDefaultLanguage,
} from "@/lib/audio/languages";
import { MeetingSetupSchema } from "@/types/meeting";

function fakeStorage(initial: Record<string, string> = {}) {
  const store = { ...initial };
  return {
    store,
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("speech-to-text language", () => {
  it("defaults to English (India) on nova-2, as before", () => {
    expect(DEFAULT_LANGUAGE).toBe("en-IN");
    expect(deepgramParams("mic-only", 16000)).toMatchObject({ model: "nova-2", language: "en-IN" });
  });

  it("passes a single language through on nova-2", () => {
    expect(deepgramParams("two-channel", 16000, "hi")).toMatchObject({ model: "nova-2", language: "hi", channels: "2" });
    expect(deepgramLanguageParams("en-US")).toEqual({ model: "nova-2", language: "en-US" });
  });

  it("uses nova-3 for mixed Hindi and English", () => {
    expect(deepgramParams("mic-only", 48000, "multi")).toMatchObject({ model: "nova-3", language: "multi" });
  });

  it("only accepts known language codes", () => {
    expect(isTranscriptionLanguage("hi")).toBe(true);
    expect(isTranscriptionLanguage("xx")).toBe(false);
    expect(isTranscriptionLanguage(undefined)).toBe(false);
  });

  it("keeps the language on the meeting setup and allows older setups without it", () => {
    const base = {
      userCompany: "", userName: "", userRole: "", userGoal: "Close at 40k", walkAwayCondition: "",
      priorities: ["", "", ""], counterpartyCompany: "Acme", counterpartyContact: "", counterpartyRole: "", meetingTopic: "",
    };
    expect(MeetingSetupSchema.parse({ ...base, transcriptionLanguage: "multi" }).transcriptionLanguage).toBe("multi");
    expect(MeetingSetupSchema.safeParse(base).success).toBe(true);
    expect(MeetingSetupSchema.safeParse({ ...base, transcriptionLanguage: "klingon" }).success).toBe(false);
  });

  it("remembers the last pick and ignores bad saved values", () => {
    const storage = fakeStorage();
    vi.stubGlobal("window", { localStorage: storage });
    expect(loadDefaultLanguage()).toBe("en-IN");
    saveDefaultLanguage("hi");
    expect(storage.store[LANGUAGE_STORAGE_KEY]).toBe("hi");
    expect(loadDefaultLanguage()).toBe("hi");
    storage.store[LANGUAGE_STORAGE_KEY] = "not-a-language";
    expect(loadDefaultLanguage()).toBe("en-IN");
  });

  it("falls back to the default when storage throws", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("blocked");
        },
        setItem: () => {
          throw new Error("blocked");
        },
      },
    });
    expect(loadDefaultLanguage()).toBe("en-IN");
    expect(() => saveDefaultLanguage("fr")).not.toThrow();
  });
});
