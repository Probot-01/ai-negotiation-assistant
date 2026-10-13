import { NextResponse } from "next/server";
import { getCounterpartyHistory } from "@/lib/counterparty/history";
import { isValidMeetingId } from "@/lib/security/meetingId";
import { logger } from "@/lib/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/counterparty?company=...&exclude=<meetingId>
 * Earlier meetings with this company and what is still open from them. `history` is null when there are none.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const company = (url.searchParams.get("company") ?? "").trim();
  const exclude = url.searchParams.get("exclude") ?? undefined;
  if (!company || company.length > 200) {
    return NextResponse.json({ error: "Give a company name of up to 200 characters" }, { status: 400 });
  }
  if (exclude !== undefined && !isValidMeetingId(exclude)) {
    return NextResponse.json({ error: "Invalid meetingId" }, { status: 400 });
  }
  try {
    return NextResponse.json({ history: getCounterpartyHistory(company, exclude) });
  } catch (error) {
    logger.error("counterparty.history_failed", { error });
    return NextResponse.json({ error: "Could not load earlier meetings" }, { status: 500 });
  }
}
