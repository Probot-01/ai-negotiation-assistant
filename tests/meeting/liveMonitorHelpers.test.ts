import { describe, expect, it } from "vitest";
import { appendFinal, segmentsNotInResume, tipsByTier, toOutgoing, withInterimAsFinal } from "@/app/meeting/liveMonitorHelpers";
import type { LiveInsight } from "@/types/insight";

const seg = (text: string) => ({ speaker: "them" as const, text });

describe("segmentsNotInResume (409 retry)", () => {
  it("drops queued segments the resumed transcript already ends with", () => {
    const turns = [{ text: "Hello there." }, { text: "We need 42k. By Friday." }];
    expect(segmentsNotInResume([seg("We need 42k."), seg("By Friday.")], turns)).toEqual([]);
  });

  it("keeps segments that hadn't reached the transcript yet", () => {
    const turns = [{ text: "Hello there." }, { text: "We need 42k." }];
    expect(segmentsNotInResume([seg("We need 42k."), seg("By Friday.")], turns)).toEqual([seg("By Friday.")]);
  });

  it("keeps everything when the transcript doesn't end with them", () => {
    const turns = [{ text: "Something else entirely." }];
    const queued = [seg("We need 42k.")];
    expect(segmentsNotInResume(queued, turns)).toEqual(queued);
    expect(segmentsNotInResume(queued, [])).toEqual(queued);
  });

  it("matches across lines the screen merged and ignores spacing", () => {
    const turns = [{ text: "ok   so  we" }, { text: "agree" }];
    expect(segmentsNotInResume([seg("so"), seg("we agree")], turns)).toEqual([]);
  });
});

describe("toOutgoing", () => {
  it("labels with the mapping at send time", () => {
    expect(toOutgoing({ speakerId: 0, voice: 0, text: "hi" }, "me")).toEqual({ speaker: "us", text: "hi" });
    expect(toOutgoing({ speakerId: 0, voice: 0, text: "hi" }, "them")).toEqual({ speaker: "them", text: "hi", voice: "0" });
    expect(toOutgoing({ speakerId: 1, voice: 3, text: "yo" }, "me")).toEqual({ speaker: "them", text: "yo", voice: "3" });
  });
});

describe("tipsByTier", () => {
  const tip = (id: string, tier: LiveInsight["tier"], extra: Partial<LiveInsight & { faded: boolean }> = {}) => ({
    id, tier, type: "question" as const, text: `tip ${id}`, relatedEntityIds: [], timestamp: "2026-10-10T12:00:00Z", ...extra,
  });

  it("puts query-tier tips in their own list for the main panel", () => {
    const { interrupt, pause, query } = tipsByTier([
      tip("a", "interrupt"),
      tip("b", "pause"),
      tip("c", "query"),
      tip("d", "query", { faded: true }),
      tip("e", "query", { type: "commitment" }),
      tip("f", "interrupt", { type: "commitment" }),
    ]);
    expect(interrupt.map(t => t.id)).toEqual(["a"]);
    expect(pause.map(t => t.id)).toEqual(["b"]);
    expect(query.map(t => t.id)).toEqual(["c"]);
  });
});

describe("appendFinal and withInterimAsFinal (saving on reload)", () => {
  const id = () => "id";
  it("joins a line from the same voice and starts a new one for another", () => {
    let t = appendFinal([], "Hello", 0, 0, id);
    t = appendFinal(t, " there ", 0, 0, id);
    t = appendFinal(t, "Hi", 1, 1, id);
    t = appendFinal(t, "   ", 1, 1, id);
    expect(t.map(s => s.text)).toEqual(["Hello there", "Hi"]);
  });

  it("keeps words still being spoken as final lines and queues them for the coach", () => {
    const start = appendFinal([], "We can do", 1, 1, id);
    const { transcript, added } = withInterimAsFinal(start, { 1: { text: "ninety six", voice: 1 }, 0: { text: " ", voice: 0 } }, id);
    expect(transcript.map(s => s.text)).toEqual(["We can do ninety six"]);
    expect(added).toEqual([{ speakerId: 1, voice: 1, text: "ninety six" }]);
  });
});
