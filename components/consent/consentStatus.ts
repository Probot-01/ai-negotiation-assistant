/**
 * Whether consent for a meeting is already on record (GET /api/consent), so a page refresh
 * doesn't ask everyone again. Any failure counts as "not on record": the dialog is shown.
 */
export async function fetchConsentOnRecord(
  meetingId: string,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  try {
    const res = await fetchImpl(`/api/consent?meetingId=${encodeURIComponent(meetingId)}`, { cache: "no-store" });
    if (!res.ok) return false;
    const data = await res.json();
    return data?.consented === true || (Array.isArray(data?.records) && data.records.length > 0);
  } catch {
    return false;
  }
}
