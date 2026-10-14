/**
 * The client address used to key rate limits and the login lockout.
 *
 * X-Forwarded-For can be set to anything by the client, so it is only trusted when
 * TRUST_PROXY_HOPS says how many proxies in front of the app append to it. With N
 * trusted proxies the client is the Nth entry from the right; anything left of it
 * was written by the client. With 0 (the default) the headers are ignored and every
 * request without a platform-provided IP shares one bucket.
 */
export function trustedProxyHops(env: Record<string, string | undefined> = process.env): number {
  const hops = Number(env.TRUST_PROXY_HOPS ?? 0);
  return Number.isInteger(hops) && hops > 0 ? hops : 0;
}

export function clientIp(headers: Headers, ip?: string, hops: number = trustedProxyHops()): string {
  if (ip) return ip;
  if (hops === 0) return "local";
  const chain = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (chain.length >= hops) return chain[chain.length - hops];
  // Fewer entries than trusted proxies: the request didn't come through all of them.
  return headers.get("x-real-ip")?.trim() || "local";
}
