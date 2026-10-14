/**
 * Single-user access gate. The session cookie holds "<expiry>.<hmac>", signed with
 * APP_ACCESS_PASSWORD, so changing the password signs everyone out.
 * Uses Web Crypto only, so it runs in both the Edge middleware and Node routes.
 */

export const SESSION_COOKIE = "negoiq_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

/**
 * Whether the session cookie is marked Secure. On by default in production, where the
 * app should sit behind HTTPS; COOKIE_SECURE=false allows a first run over plain HTTP,
 * where browsers silently drop Secure cookies and login loops back to /login.
 */
export function secureCookies(env: Record<string, string | undefined> = process.env): boolean {
  const flag = env.COOKIE_SECURE?.trim().toLowerCase();
  if (flag === "false" || flag === "0") return false;
  if (flag === "true" || flag === "1") return true;
  return env.NODE_ENV === "production";
}

export function getAccessPassword(): string | undefined {
  const value = process.env.APP_ACCESS_PASSWORD;
  return value && value.length > 0 ? value : undefined;
}

async function sign(message: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`negoiq-session:${message}`));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createSessionToken(secret: string): Promise<string> {
  const expires = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS;
  return `${expires}.${await sign(String(expires), secret)}`;
}

export async function verifySessionToken(token: string | undefined, secret: string): Promise<boolean> {
  if (!token) return false;
  const [expires, signature] = token.split(".");
  if (!expires || !signature || !/^\d+$/.test(expires)) return false;
  if (Number(expires) < Math.floor(Date.now() / 1000)) return false;
  return constantTimeEqual(signature, await sign(expires, secret));
}

export async function passwordMatches(candidate: string, secret: string): Promise<boolean> {
  // Compare HMACs of both values so the comparison time doesn't depend on the password.
  return constantTimeEqual(await sign(`pw:${candidate}`, secret), await sign(`pw:${secret}`, secret));
}
