import { describe, expect, it } from "vitest";
import { classifyClaudeError, serviceIssues, statusForClaudeFailure, type ServiceInputs } from "@/lib/live/serviceStatus";

const ok: ServiceInputs = {
  online: true,
  serverUnreachable: false,
  audioStatus: "active",
  transcriptionError: null,
  coachFailures: 0,
  coachReason: null,
  stoppedByReload: false,
};

const ids = (s: Partial<ServiceInputs>) => serviceIssues({ ...ok, ...s }).map(i => i.id);

describe("classifyClaudeError", () => {
  it("sorts Anthropic SDK errors by status and type", () => {
    expect(classifyClaudeError({ status: 529, message: "Overloaded" })).toBe("overloaded");
    expect(classifyClaudeError({ status: 500, error: { type: "error", error: { type: "overloaded_error" } } })).toBe("overloaded");
    expect(classifyClaudeError({ status: 429 })).toBe("rate_limited");
    expect(classifyClaudeError({ status: 401 })).toBe("auth");
    expect(classifyClaudeError({ status: 403 })).toBe("auth");
    expect(classifyClaudeError(Object.assign(new Error("Connection error."), { name: "APIConnectionError" }))).toBe("unreachable");
    expect(classifyClaudeError(new Error("ANTHROPIC_API_KEY is not set. Add it to .env.local."))).toBe("no_key");
    expect(classifyClaudeError(new Error("[Live coach] Claude's response was cut off at max_tokens."))).toBe("failed");
    expect(classifyClaudeError(null)).toBe("failed");
    expect(classifyClaudeError("weird")).toBe("failed");
  });

  it("maps reasons to HTTP statuses", () => {
    expect(statusForClaudeFailure("rate_limited")).toBe(429);
    expect(statusForClaudeFailure("overloaded")).toBe(503);
    expect(statusForClaudeFailure("unreachable")).toBe(503);
    expect(statusForClaudeFailure("auth")).toBe(500);
  });
});

describe("serviceIssues", () => {
  it("is empty when everything works", () => {
    expect(serviceIssues(ok)).toEqual([]);
  });

  it("says when the device is offline, and that audio is being kept while listening", () => {
    const [issue] = serviceIssues({ ...ok, online: false });
    expect(issue).toMatchObject({ id: "offline", level: "down" });
    expect(issue.detail).toMatch(/Audio is kept/);
    expect(serviceIssues({ ...ok, online: false, audioStatus: "stopped" })[0].detail).toMatch(/saved in this browser/);
  });

  it("doesn't blame the server or Claude while offline", () => {
    expect(ids({ online: false, serverUnreachable: true, coachFailures: 5, coachReason: "overloaded" })).toEqual(["offline"]);
  });

  it("names the server when it doesn't answer", () => {
    expect(ids({ serverUnreachable: true })).toEqual(["server"]);
  });

  it("shows a Deepgram reconnect as degraded and a stop as down, with the reason", () => {
    expect(serviceIssues({ ...ok, audioStatus: "reconnecting" })[0]).toMatchObject({ id: "transcription", level: "degraded" });
    const [down] = serviceIssues({ ...ok, audioStatus: "stopped", transcriptionError: "Couldn't connect to the transcription service." });
    expect(down).toMatchObject({ id: "transcription", level: "down" });
    expect(down.detail).toBe("Couldn't connect to the transcription service. Press Start Listening to try again.");
  });

  it("waits for two Claude failures in a row before showing a banner", () => {
    expect(ids({ coachFailures: 1, coachReason: "overloaded" })).toEqual([]);
    const [issue] = serviceIssues({ ...ok, coachFailures: 2, coachReason: "overloaded" });
    expect(issue).toMatchObject({ id: "coach", level: "degraded" });
    expect(issue.title).toMatch(/overloaded/);
  });

  it("shows a bad or missing Claude key at once, as down", () => {
    expect(serviceIssues({ ...ok, coachFailures: 1, coachReason: "auth" })[0]).toMatchObject({ id: "coach", level: "down" });
    expect(serviceIssues({ ...ok, coachFailures: 1, coachReason: "no_key" })[0].title).toMatch(/no Claude key/);
  });

  it("offers to carry on after a reload until listening starts again", () => {
    expect(ids({ stoppedByReload: true, audioStatus: "idle" })).toEqual(["reloaded"]);
    expect(ids({ stoppedByReload: true, audioStatus: "active" })).toEqual([]);
  });

  it("puts the most serious issue first", () => {
    const list = serviceIssues({
      ...ok,
      audioStatus: "idle",
      stoppedByReload: true,
      coachFailures: 3,
      coachReason: "rate_limited",
      transcriptionError: "Lost the connection.",
    });
    expect(list.map(i => i.level)).toEqual(["down", "degraded", "info"]);
  });
});
