/**
 * Startup environment checks. Called once from instrumentation.ts when the
 * Node server boots, and reused by /api/health.
 */

type EnvSource = Record<string, string | undefined>;

/** The app cannot do its core job without these. */
export const REQUIRED_ENV = ["ANTHROPIC_API_KEY", "DEEPGRAM_API_KEY", "APP_ACCESS_PASSWORD"] as const;

/** Features degrade without these, but the app still runs. */
export const OPTIONAL_ENV = [
  "TAVILY_API_KEY",
  "DEEPGRAM_PROJECT_ID",
  "CHROMA_HOST",
  "CHROMA_PORT",
  "MEETING_RETENTION_DAYS",
  "MEETING_COST_CAP_USD",
  "TRUST_PROXY_HOPS",
  "COOKIE_SECURE",
  "LOG_LEVEL",
  "RATE_LIMIT_DISABLED",
  "BACKUP_KEEP",
  "BACKUP_DIR",
] as const;

export interface EnvReport {
  ok: boolean;
  missing: string[];
  invalid: string[];
  warnings: string[];
}

const isSet = (value: string | undefined) => typeof value === "string" && value.trim().length > 0;

export function checkEnv(env: EnvSource = process.env): EnvReport {
  const missing = REQUIRED_ENV.filter((name) => !isSet(env[name]));
  const invalid: string[] = [];
  const warnings: string[] = [];

  const port = env.CHROMA_PORT;
  if (isSet(port) && !/^\d{1,5}$/.test(port!.trim())) {
    invalid.push("CHROMA_PORT must be a port number");
  }
  const retention = env.MEETING_RETENTION_DAYS;
  if (isSet(retention) && !/^\d+$/.test(retention!.trim())) {
    invalid.push("MEETING_RETENTION_DAYS must be a whole number of days (0 turns retention off)");
  }
  const cap = env.MEETING_COST_CAP_USD;
  if (isSet(cap) && !(Number(cap) > 0)) {
    invalid.push("MEETING_COST_CAP_USD must be a positive number of dollars");
  }
  const hops = env.TRUST_PROXY_HOPS;
  if (isSet(hops) && !/^\d+$/.test(hops!.trim())) {
    invalid.push("TRUST_PROXY_HOPS must be a whole number (0 when no proxy is in front of the app)");
  }
  const keep = env.BACKUP_KEEP;
  if (isSet(keep) && !/^\d+$/.test(keep!.trim())) {
    invalid.push("BACKUP_KEEP must be a whole number of daily backups to keep (0 turns backups off)");
  }
  const secure = env.COOKIE_SECURE?.trim().toLowerCase();
  if (isSet(secure) && !["true", "false", "1", "0"].includes(secure!)) {
    invalid.push("COOKIE_SECURE must be true or false");
  }
  const level = env.LOG_LEVEL?.trim().toLowerCase();
  if (isSet(level) && !["debug", "info", "warn", "error"].includes(level!)) {
    invalid.push("LOG_LEVEL must be debug, info, warn or error");
  }
  if (isSet(env.APP_ACCESS_PASSWORD) && env.APP_ACCESS_PASSWORD!.length < 12) {
    warnings.push("APP_ACCESS_PASSWORD is shorter than 12 characters");
  }
  if (!isSet(env.TAVILY_API_KEY)) {
    warnings.push("TAVILY_API_KEY is not set, so pre-meeting research has no web search");
  }
  if (env.NODE_ENV === "production" && secure && ["false", "0"].includes(secure)) {
    warnings.push("COOKIE_SECURE is off, so the login cookie is sent over plain HTTP; turn it back on once HTTPS is set up");
  }
  if (!isSet(env.CHROMA_HOST)) {
    warnings.push("CHROMA_HOST is not set, so ChromaDB is expected at localhost");
  }

  return { ok: missing.length === 0 && invalid.length === 0, missing, invalid, warnings };
}

/**
 * Logs the report. In production a missing or invalid variable stops the server,
 * so a bad deploy fails at boot instead of on the first request.
 */
export function validateEnvOnStartup(env: EnvSource = process.env): EnvReport {
  const report = checkEnv(env);
  const problems = [
    ...report.missing.map((name) => `${name} is not set`),
    ...report.invalid,
  ];

  for (const warning of report.warnings) console.warn(`[env] ${warning}`);

  if (problems.length > 0) {
    const message = `[env] Configuration problems:\n  - ${problems.join("\n  - ")}\nSee .env.example and docs/DEPLOY.md.`;
    if (env.NODE_ENV === "production") throw new Error(message);
    console.warn(message);
  }
  return report;
}

/**
 * Next.js logs an error thrown from instrumentation but keeps serving, so exit
 * explicitly. The host's restart policy and health checks then surface the failure.
 */
export function enforceEnvOnStartup(env: EnvSource = process.env): void {
  try {
    validateEnvOnStartup(env);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
