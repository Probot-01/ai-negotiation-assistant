/**
 * lib/intel/context.ts
 *
 * Everything outside this meeting's transcript that the deep read connects it to:
 * earlier meetings with the same counterparty (saved outcomes, their open promises and
 * ours, the final deep read of each), passages from those meetings' transcripts in Chroma,
 * and the uploaded documents most relevant to what is being discussed now.
 *
 * Every lookup is best effort: Chroma being down or there being no history only means
 * the read has less to go on, which it is told about.
 */
import { getCounterpartyHistory, type CounterpartyHistory } from "@/lib/counterparty/history";
import { embedQuery } from "@/lib/rag/embedder";
import { queryChunks } from "@/lib/db/vectorStore";
import { readIntel } from "@/lib/intel/store";
import type { MeetingSetup } from "@/types/meeting";
import type { IntelReport } from "@/types/intel";

/** Earlier meetings whose transcripts and deep reads are pulled in (most recent first). */
export const MAX_PAST_MEETINGS = 3;
const EXCERPTS_PER_PAST_MEETING = 3;
const MAX_DOC_EXCERPTS = 6;
/** Chroma plus the local embedder; past this the read goes ahead without them. */
const RETRIEVAL_TIMEOUT_MS = 10_000;
/** How much of the latest transcript steers retrieval. */
const QUERY_TAIL_CHARS = 1500;

export interface PastIntelSummary {
  meetingId: string;
  date: string;
  headline: string;
  insights: { title: string; insight: string; basis: string }[];
  openQuestions: string[];
}

export interface IntelContext {
  history: CounterpartyHistory | null;
  pastIntel: PastIntelSummary[];
  pastExcerpts: { meetingId: string; date: string; text: string }[];
  documents: { filename: string; text: string }[];
  notes: string[];
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      }
    );
  });
}

function summarizePastIntel(meetingId: string, date: string, report: IntelReport): PastIntelSummary {
  return {
    meetingId,
    date,
    headline: report.headline,
    insights: report.insights.slice(0, 6).map((i) => ({ title: i.title, insight: i.insight, basis: i.basis })),
    openQuestions: report.questionsToAsk.slice(0, 4).map((q) => q.question),
  };
}

/** The query that steers retrieval: what we want, plus what is being said right now. */
export function retrievalQuery(setup: Partial<MeetingSetup>, transcript: string): string {
  const goal = [setup.userGoal, setup.meetingTopic].map((s) => s?.trim()).filter(Boolean).join("\n");
  return `${goal}\n${transcript.slice(-QUERY_TAIL_CHARS)}`.trim();
}

export async function gatherIntelContext(
  meetingId: string,
  setup: Partial<MeetingSetup>,
  transcript: string
): Promise<IntelContext> {
  const notes: string[] = [];

  let history: CounterpartyHistory | null = null;
  try {
    history = setup.counterpartyCompany ? getCounterpartyHistory(setup.counterpartyCompany, meetingId) : null;
  } catch (error) {
    console.warn("[intel] Counterparty history unavailable:", error);
    notes.push("Earlier meetings could not be read.");
  }
  const past = (history?.meetings ?? []).slice(0, MAX_PAST_MEETINGS);
  if (past.length === 0) notes.push("No earlier meetings with this counterparty were saved.");

  const pastIntel: PastIntelSummary[] = [];
  for (const m of past) {
    try {
      const saved = readIntel(m.meetingId);
      const report = saved?.final ?? saved?.live;
      if (report) pastIntel.push(summarizePastIntel(m.meetingId, m.date, report));
    } catch {
      // A damaged file only loses that meeting's earlier read.
    }
  }

  const query = retrievalQuery(setup, transcript);
  const retrieval = (async () => {
    if (!query) return { documents: [], pastExcerpts: [] };
    const vector = await embedQuery(query);
    const [docs, ...pastChunks] = await Promise.all([
      queryChunks(meetingId, vector, MAX_DOC_EXCERPTS, { sourceType: "upload" }).catch(() => []),
      ...past.map((m) =>
        queryChunks(m.meetingId, vector, EXCERPTS_PER_PAST_MEETING, { sourceType: "recap" })
          .then((chunks) => chunks.map((c) => ({ meetingId: m.meetingId, date: m.date, text: c.text })))
          .catch(() => [])
      ),
    ]);
    return {
      documents: docs.map((c) => ({ filename: c.metadata.filename ?? c.metadata.sourceId, text: c.text })),
      pastExcerpts: pastChunks.flat(),
    };
  })();

  const failed = { documents: [], pastExcerpts: [], failed: true as const };
  const found = await withTimeout<Awaited<typeof retrieval> | typeof failed>(
    retrieval.catch((error) => {
      console.warn("[intel] Document and transcript search failed:", error);
      return failed;
    }),
    RETRIEVAL_TIMEOUT_MS,
    failed
  );
  if ("failed" in found) notes.push("Uploaded documents and earlier transcripts could not be searched.");

  return { history, pastIntel, pastExcerpts: found.pastExcerpts, documents: found.documents, notes };
}
