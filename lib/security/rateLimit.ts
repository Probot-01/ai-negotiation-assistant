/**
 * lib/security/rateLimit.ts
 *
 * A small fixed-window rate limiter for the API, keyed by client IP and route group.
 * It runs inside middleware (edge runtime), so it uses no Node APIs.
 *
 * Counts are kept in this server process's memory: good enough for one server or
 * local use. On a host that runs many instances, each instance counts separately;
 * swap the store for Redis/Upstash there.
 */

export interface RateLimitRule {
  /** Groups routes that share one budget, e.g. "ai" or "login". */
  bucket: string;
  limit: number;
  windowMs: number;
}

import { clientIp } from "./clientIp";

const MINUTE = 60_000;

/**
 * Which budget a request draws from, or null for no limit.
 * Live analysis is called once per transcript segment, so it gets the largest budget.
 */
export function rateLimitRuleFor(pathname: string, method: string): RateLimitRule | null {
  if (!pathname.startsWith("/api/")) return null;
  if (pathname === "/api/auth/login") return { bucket: "login", limit: 10, windowMs: MINUTE };
  // Each token request creates a real Deepgram key, and the route is a GET, so it is limited before reads are let through.
  if (pathname === "/api/deepgram/token") return { bucket: "deepgram", limit: 30, windowMs: MINUTE };
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return null;
  if (pathname === "/api/analyze") return { bucket: "analyze", limit: 240, windowMs: MINUTE };
  return { bucket: "api", limit: 60, windowMs: MINUTE };
}

interface Window {
  count: number;
  resetAt: number;
}

const MAX_KEYS = 10_000;
const windows = new Map<string, Window>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Seconds until the window resets (only meaningful when not allowed). */
  retryAfterSec: number;
}

export function checkRateLimit(key: string, rule: RateLimitRule, now = Date.now()): RateLimitResult {
  const mapKey = `${rule.bucket}:${key}`;
  let w = windows.get(mapKey);

  if (!w || now >= w.resetAt) {
    if (!w && windows.size >= MAX_KEYS) pruneExpired(now);
    w = { count: 0, resetAt: now + rule.windowMs };
    windows.set(mapKey, w);
  }

  w.count += 1;
  const allowed = w.count <= rule.limit;
  return {
    allowed,
    remaining: Math.max(0, rule.limit - w.count),
    retryAfterSec: Math.max(1, Math.ceil((w.resetAt - now) / 1000)),
  };
}

function pruneExpired(now: number) {
  windows.forEach((w, k) => {
    if (now >= w.resetAt) windows.delete(k);
  });
  // Still full (an attack from many IPs): start over rather than grow without bound.
  if (windows.size >= MAX_KEYS) windows.clear();
}

export function resetRateLimits(): void {
  windows.clear();
}

/** The client address for rate limiting; see clientIp for when X-Forwarded-For is trusted. */
export function clientKey(headers: Headers, ip?: string): string {
  return clientIp(headers, ip);
}

export function rateLimitDisabled(): boolean {
  return process.env.RATE_LIMIT_DISABLED === "1" || process.env.RATE_LIMIT_DISABLED === "true";
}
