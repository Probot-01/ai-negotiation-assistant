/**
 * /api/intel: the deep read of a meeting.
 *
 * POST runs one (live, during the meeting; final, after it) and saves it. GET returns the
 * saved ones, so a reload or the recap page doesn't pay for a new read.
 */
import { NextRequest, NextResponse } from "next/server";
import { IntelAgent } from "@/lib/agents/intelAgent";
import { gatherIntelContext } from "@/lib/intel/context";
import { readIntel, saveIntel } from "@/lib/intel/store";
import { isValidMeetingId } from "@/lib/security/meetingId";
import { UsageCapError, withMeeting } from "@/lib/observability/usage";
import { MeetingDeletedError, isMeetingDeleted } from "@/lib/privacy/tombstones";
import { classifyClaudeError, statusForClaudeFailure } from "@/lib/live/serviceStatus";
import { IntelRequestSchema } from "@/types/intel";
import { MIN_INTEL_WORDS, claimIntelSlot } from "@/lib/intel/throttle";
import type { MeetingSetup } from "@/types/meeting";
import type { StrategyBrief } from "@/types/strategy";
import type { ResearchSummary } from "@/types/research";

export const runtime = "nodejs";
export const maxDuration = 300;

const deleted = () => NextResponse.json({ error: "This meeting's data was deleted." }, { status: 410 });

export async function GET(req: NextRequest) {
  const meetingId = req.nextUrl.searchParams.get("meetingId");
  if (!isValidMeetingId(meetingId)) return NextResponse.json({ error: "Invalid meetingId" }, { status: 400 });
  const saved = readIntel(meetingId);
  if (!saved || (!saved.live && !saved.final)) return NextResponse.json({ error: "No deep read yet" }, { status: 404 });
  return NextResponse.json(saved);
}

export async function POST(req: NextRequest) {
  const parsed = IntelRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Missing or invalid fields", details: parsed.error.flatten() }, { status: 400 });
  }
  const { meetingId, mode, transcript } = parsed.data;
  if (isMeetingDeleted(meetingId)) return deleted();

  const words = transcript.trim().split(/\s+/).filter(Boolean).length;
  if (words < MIN_INTEL_WORDS) {
    return NextResponse.json({ error: `Not enough conversation yet for a deep read (${words} of ${MIN_INTEL_WORDS} words).`, tooShort: true }, { status: 400 });
  }
  const slot = claimIntelSlot(meetingId, mode);
  if (!slot.ok) {
    return "busy" in slot
      ? NextResponse.json({ error: "A deep read of this meeting is already running.", busy: true }, { status: 409 })
      : NextResponse.json({ error: "The last deep read was moments ago.", tooSoon: true, retryAfterMs: slot.retryAfterMs }, { status: 429 });
  }

  let succeeded = false;
  try {
    const setup = parsed.data.setup as Partial<MeetingSetup>;
    const previousSaved = readIntel(meetingId);
    const report = await withMeeting(meetingId, async () => {
      const context = await gatherIntelContext(meetingId, setup, transcript);
      return new IntelAgent().run({
        mode,
        meetingId,
        transcript,
        setup,
        strategy: (parsed.data.strategy ?? null) as Partial<StrategyBrief> | null,
        research: (parsed.data.research ?? null) as Partial<ResearchSummary> | null,
        deal: { dealSheet: parsed.data.dealSheet, concessions: parsed.data.concessions, people: parsed.data.people },
        context,
        // The final read compares against the last live one; a live read against the one before it.
        previous: previousSaved?.live ?? null,
      });
    });
    if (isMeetingDeleted(meetingId)) return deleted();
    try {
      saveIntel(meetingId, report);
    } catch (error) {
      if (error instanceof MeetingDeletedError) return deleted();
      console.error("[/api/intel] Could not save the deep read (non-fatal):", error);
    }
    succeeded = true;
    return NextResponse.json(report);
  } catch (error) {
    if (error instanceof MeetingDeletedError) return deleted();
    if (error instanceof UsageCapError) return NextResponse.json({ error: error.message, capReached: true }, { status: 402 });
    console.error("[/api/intel] Deep read failed:", error);
    const reason = classifyClaudeError(error);
    return NextResponse.json({ error: "The deep read failed. Try again in a minute.", reason }, { status: statusForClaudeFailure(reason) });
  } finally {
    slot.release(succeeded);
  }
}
