import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  createSessionToken,
  getAccessPassword,
  passwordMatches,
  secureCookies,
} from "@/lib/security/session";
import { clearLoginFailures, clientKey, loginRetryAfterMs, recordLoginFailure } from "@/lib/security/loginRateLimit";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const secret = getAccessPassword();
  if (!secret) {
    return NextResponse.json({ error: "APP_ACCESS_PASSWORD is not set" }, { status: 503 });
  }

  const client = clientKey(req.headers, req.ip);
  const retryAfterMs = loginRetryAfterMs(client);
  if (retryAfterMs > 0) {
    return NextResponse.json(
      { error: "Too many wrong passwords. Try again later." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(retryAfterMs / 1000)) } }
    );
  }

  const body = await req.json().catch(() => null);
  const password = typeof body?.password === "string" ? body.password : "";

  if (!(await passwordMatches(password, secret))) {
    recordLoginFailure(client);
    // Small delay to slow down guessing.
    await new Promise((r) => setTimeout(r, 500));
    return NextResponse.json({ error: "Incorrect password" }, { status: 401 });
  }

  clearLoginFailures(client);
  const res = NextResponse.json({ success: true });
  res.cookies.set(SESSION_COOKIE, await createSessionToken(secret), {
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies(),
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return res;
}
