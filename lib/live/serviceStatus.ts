/**
 * lib/live/serviceStatus.ts
 *
 * Which outside service is failing during a live meeting, in words the user can act on.
 * The server sorts Claude errors into a few reasons (classifyClaudeError); the meeting screen
 * combines those with the network, the server and the transcription state (serviceIssues) and
 * shows the result as one banner. Pure functions, so the rules are unit-tested.
 */

export type ClaudeFailure = "overloaded" | "rate_limited" | "auth" | "no_key" | "unreachable" | "failed";

const CLAUDE_FAILURES: readonly ClaudeFailure[] = ["overloaded", "rate_limited", "auth", "no_key", "unreachable", "failed"];

export function isClaudeFailure(value: unknown): value is ClaudeFailure {
  return typeof value === "string" && (CLAUDE_FAILURES as readonly string[]).includes(value);
}

/**
 * Sorts an error thrown by a Claude call. Reads the Anthropic SDK's error shape (status, name)
 * rather than importing its classes, so wrapped or re-thrown errors still sort correctly.
 */
export function classifyClaudeError(error: unknown): ClaudeFailure {
  const err = error as {
    status?: unknown;
    name?: unknown;
    message?: unknown;
    error?: { type?: unknown; error?: { type?: unknown } };
  } | null;
  const status = typeof err?.status === "number" ? err.status : undefined;
  const name = typeof err?.name === "string" ? err.name : "";
  const message = typeof err?.message === "string" ? err.message : "";
  const type = String(err?.error?.error?.type ?? err?.error?.type ?? "");

  if (/ANTHROPIC_API_KEY is not set/.test(message)) return "no_key";
  if (status === 401 || status === 403 || type === "authentication_error" || type === "permission_error") return "auth";
  if (status === 429 || type === "rate_limit_error") return "rate_limited";
  if (status === 529 || type === "overloaded_error" || /overloaded/i.test(message)) return "overloaded";
  if (
    name === "APIConnectionError" ||
    name === "APIConnectionTimeoutError" ||
    /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed|Connection error/i.test(message)
  ) {
    return "unreachable";
  }
  return "failed";
}

/** HTTP status the live routes answer with for each Claude failure. */
export function statusForClaudeFailure(reason: ClaudeFailure): number {
  if (reason === "rate_limited") return 429;
  if (reason === "overloaded" || reason === "unreachable") return 503;
  return 500;
}

export type IssueLevel = "down" | "degraded" | "info";

export interface ServiceIssue {
  id: "offline" | "server" | "transcription" | "coach" | "reloaded";
  level: IssueLevel;
  title: string;
  detail: string;
}

export interface ServiceInputs {
  /** navigator.onLine */
  online: boolean;
  /** The NegotiationIQ server didn't answer (network error, or a 502/503/504 from a proxy). */
  serverUnreachable: boolean;
  /** Capture status from AudioCapture: idle, requesting, active, reconnecting, stopped. */
  audioStatus: string;
  /** Why transcription stopped on its own, if it did. */
  transcriptionError: string | null;
  /** Consecutive failed live analyses, and why the last one failed. */
  coachFailures: number;
  coachReason: ClaudeFailure | null;
  /** The page was reloaded (or restored) while listening, so listening stopped. */
  stoppedByReload: boolean;
}

/** Failures in a row before a passing Claude hiccup is worth a banner (the server retries too). */
export const COACH_FAILURES_BEFORE_BANNER = 2;

function coachIssue(reason: ClaudeFailure | null): Omit<ServiceIssue, "id"> {
  const keepGoing = "Your transcript is still being saved, and the coach catches up when Claude is back.";
  switch (reason) {
    case "overloaded":
      return { level: "degraded", title: "Claude is overloaded right now, so tips are delayed.", detail: keepGoing };
    case "rate_limited":
      return { level: "degraded", title: "Claude's rate limit was reached, so tips are delayed.", detail: keepGoing };
    case "auth":
      return {
        level: "down",
        title: "The live coach can't sign in to Claude.",
        detail: "The server's ANTHROPIC_API_KEY was rejected. Transcription still works.",
      };
    case "no_key":
      return {
        level: "down",
        title: "The live coach is off: no Claude key is set.",
        detail: "Add ANTHROPIC_API_KEY on the server. Transcription still works.",
      };
    case "unreachable":
      return { level: "down", title: "The server can't reach Claude, so there are no tips for now.", detail: keepGoing };
    default:
      return { level: "degraded", title: "The live coach is having trouble.", detail: keepGoing };
  }
}

/** Everything worth telling the user right now, most serious first. */
export function serviceIssues(s: ServiceInputs): ServiceIssue[] {
  const issues: ServiceIssue[] = [];
  const listening = s.audioStatus === "active" || s.audioStatus === "reconnecting";

  if (!s.online) {
    issues.push({
      id: "offline",
      level: "down",
      title: "You're offline.",
      detail: listening
        ? "Audio is kept for up to a minute and sent when the connection is back. Tips pause until then."
        : "Your transcript is saved in this browser. Tips and questions need a connection.",
    });
  } else if (s.serverUnreachable) {
    issues.push({
      id: "server",
      level: "down",
      title: "Can't reach the NegotiationIQ server.",
      detail: "Your transcript is saved in this browser and goes to the coach when the server answers again.",
    });
  }

  if (s.transcriptionError) {
    issues.push({
      id: "transcription",
      level: "down",
      title: "Transcription stopped.",
      detail: `${s.transcriptionError.trim()} Press Start Listening to try again.`,
    });
  } else if (s.audioStatus === "reconnecting" && s.online) {
    issues.push({
      id: "transcription",
      level: "degraded",
      title: "Reconnecting to transcription (Deepgram).",
      detail: "Audio is kept and will catch up once it's back.",
    });
  }

  const authLike = s.coachReason === "auth" || s.coachReason === "no_key";
  if (s.online && !s.serverUnreachable && s.coachFailures >= (authLike ? 1 : COACH_FAILURES_BEFORE_BANNER)) {
    issues.push({ id: "coach", ...coachIssue(s.coachReason) });
  }

  if (s.stoppedByReload && !listening) {
    issues.push({
      id: "reloaded",
      level: "info",
      title: "Listening stopped when the page reloaded.",
      detail: "Your transcript, tips and deal sheet are kept. Start listening again to carry on.",
    });
  }

  const rank: Record<IssueLevel, number> = { down: 0, degraded: 1, info: 2 };
  return issues.sort((a, b) => rank[a.level] - rank[b.level]);
}
