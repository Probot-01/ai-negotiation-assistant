/**
 * Where to send the user after login. Only same-origin paths are allowed, so a crafted
 * /login?next=... link can't bounce someone to another site. Browsers treat "/\evil.com"
 * like "//evil.com", so backslashes and control characters are refused outright.
 */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return "/";
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return "/";
  try {
    const base = "http://same-origin.invalid";
    const url = new URL(next, base);
    if (url.origin !== base) return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}
