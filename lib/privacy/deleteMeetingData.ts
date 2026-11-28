import fs from "fs";
import { deleteMeetingCollection, meetingCollectionExists } from "@/lib/db/vectorStore";
import { meetingDataPath } from "@/lib/security/meetingId";
import { clearLiveSession } from "@/lib/agents/liveSessionStore";
import { deleteMeetingUsage } from "@/lib/observability/usage";
import { markMeetingDeleted } from "@/lib/privacy/tombstones";

/** Every folder under data/ that holds one <meetingId>.json per meeting. */
export const MEETING_DATA_SUBDIRS = ["graphs", "outcomes", "consent", "feedback", "activity", "usage", "followups", "recaps", "intel"] as const;

const CHROMA_ATTEMPTS = 3;
const CHROMA_RETRY_DELAY_MS = 500;

export interface DeleteResult {
  /** True when the meeting had a search index in Chroma and it was dropped. */
  removedSearchIndex: boolean;
  /** data/ subfolders that had a file for this meeting, now removed. */
  removedFiles: string[];
}

/** Thrown when Chroma could not confirm the meeting's search index is gone. Nothing on disk was removed. */
export class SearchIndexDeleteError extends Error {
  constructor(meetingId: string, cause: unknown) {
    super(`Could not delete the search index for meeting ${meetingId}: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "SearchIndexDeleteError";
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Drops the collection and checks it is really gone, retrying briefly if Chroma hiccups. */
async function deleteSearchIndex(meetingId: string, retryDelayMs: number): Promise<boolean> {
  let lastError: unknown;
  let removed = false;
  for (let attempt = 1; attempt <= CHROMA_ATTEMPTS; attempt++) {
    try {
      removed = (await deleteMeetingCollection(meetingId)) === "deleted" || removed;
      if (!(await meetingCollectionExists(meetingId))) return removed;
      lastError = new Error("collection still exists after delete");
    } catch (error) {
      lastError = error;
    }
    if (attempt < CHROMA_ATTEMPTS) await sleep(retryDelayMs * attempt);
  }
  throw new SearchIndexDeleteError(meetingId, lastError);
}

/**
 * Permanently removes everything the server stores for one meeting: the ChromaDB collection
 * (research, uploaded documents, transcript embeddings), every per-meeting file under data/,
 * and the live session held in memory.
 * The search index goes first; if Chroma can't confirm it is gone this throws and leaves the
 * files alone, so a failed delete can simply be retried.
 * The meeting is tombstoned first, so a Claude call or ingest still running for it can't write
 * anything back afterwards (lib/privacy/tombstones.ts).
 * Throws on an invalid meetingId (via meetingDataPath) before deleting anything.
 */
export async function deleteMeetingData(
  meetingId: string,
  { retryDelayMs = CHROMA_RETRY_DELAY_MS }: { retryDelayMs?: number } = {}
): Promise<DeleteResult> {
  const paths = MEETING_DATA_SUBDIRS.map((subdir) => [subdir, meetingDataPath(subdir, meetingId)] as const);
  markMeetingDeleted(meetingId);

  const removedSearchIndex = await deleteSearchIndex(meetingId, retryDelayMs);
  // The live coach's in-memory transcript and deal sheet for this meeting.
  clearLiveSession(meetingId);

  const removedFiles: string[] = [];
  for (const [subdir, filePath] of paths) {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      removedFiles.push(subdir);
    }
  }
  // The in-memory token and cost totals too, so the next call can't write them back to data/usage.
  deleteMeetingUsage(meetingId);
  return { removedSearchIndex, removedFiles };
}
