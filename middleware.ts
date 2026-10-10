import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, getAccessPassword, verifySessionToken } from "@/lib/security/session";
import { checkRateLimit, clientKey, rateLimitDisabled, rateLimitRuleFor } from "@/lib/security/rateLimit";

// /api/health stays public so the host's health checks work without a session.
const PUBLIC_PATHS = new Set(["/login", "/api/auth/login", "/api/health"]);

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  // Rate limit first, so password guessing on /api/auth/login is throttled too.
  const rule = rateLimitDisabled() ? null : rateLimitRuleFor(pathname, req.method);
  if (rule) {
    const result = checkRateLimit(clientKey(req.headers, req.ip), rule);
    if (!result.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(result.retryAfterSec) } }
      );
    }
  }

  if (PUBLIC_PATHS.has(pathname)) return NextResponse.next();

  const isApi = pathname.startsWith("/api/");
  const password = getAccessPassword();

  if (!password) {
    // No password configured: open in local dev, closed in production.
    if (process.env.NODE_ENV !== "production") return NextResponse.next();
    const message = "APP_ACCESS_PASSWORD is not set; access is disabled.";
    return isApi
      ? NextResponse.json({ error: message }, { status: 503 })
      : new NextResponse(message, { status: 503 });
  }

  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (await verifySessionToken(token, password)) return NextResponse.next();

  if (isApi) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const loginUrl = new URL("/login", req.url);
  loginUrl.searchParams.set("next", pathname + search);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|fonts/).*)"],
};
