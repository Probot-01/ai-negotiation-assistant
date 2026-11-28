import { beforeEach, describe, expect, it } from "vitest";
import { loadLiveSnapshot, saveLiveSnapshot, type LiveSnapshot } from "@/lib/context/liveSnapshot";

// A minimal localStorage for the Node test environment.
class MemoryStorage {
  private data = new Map<string, string>();
  get length() { return this.data.size; }
  key(i: number) { return Array.from(this.data.keys())[i] ?? null; }
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, String(v)); }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
}

const base: LiveSnapshot = {
  speaker0Is: "me",
  speakerNames: {},
  transcript: [{ id: "a", speakerId: 0, voice: 0, text: "Hello", isFinal: true }],
  insights: [],
  commitments: [],
  dealSheet: [],
  walkAway: null,
  concessions: [],
  people: [],
};

beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemoryStorage();
});

describe("live snapshot across a reload", () => {
  it("keeps whether listening was on, the lines not yet sent to the coach, and the audio counted", () => {
    saveLiveSnapshot("m1", { ...base, wasListening: true, queued: [{ speakerId: 1, voice: 1, text: "ninety six" }], audioChannelSeconds: 120 });
    const snap = loadLiveSnapshot("m1")!;
    expect(snap.wasListening).toBe(true);
    expect(snap.queued).toEqual([{ speakerId: 1, voice: 1, text: "ninety six" }]);
    expect(snap.audioChannelSeconds).toBe(120);
  });

  it("reads snapshots saved before these fields existed, and drops malformed ones", () => {
    localStorage.setItem("negoiq-live:m2", JSON.stringify({ ...base, queued: [{ text: 5 }, { speakerId: 0, text: "ok" }], audioChannelSeconds: "x" }));
    const snap = loadLiveSnapshot("m2")!;
    expect(snap.wasListening).toBe(false);
    expect(snap.queued).toEqual([{ speakerId: 0, text: "ok" }]);
    expect(snap.audioChannelSeconds).toBe(0);
  });
});
