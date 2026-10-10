import { NextResponse } from "next/server";
import { getRetentionDays, sweepExpiredMeetings } from "@/lib/privacy/retention";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The current retention setting. */
export async function GET() {
  return NextResponse.json({ retentionDays: getRetentionDays() });
}

/** Runs the retention sweep now (it also runs on its own every few hours). Behind the app password like every API. */
export async function POST() {
  try {
    return NextResponse.json(await sweepExpiredMeetings());
  } catch (error) {
    console.error("[/api/retention] Error:", error);
    return NextResponse.json({ error: "Retention sweep failed" }, { status: 500 });
  }
}
