import type { Metadata } from "next";
import { FollowUpList } from "./FollowUpList";

export const metadata: Metadata = {
  title: "Follow-ups",
  description: "What each side agreed to do after your meetings, and by when.",
};

export default function FollowUpsPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 text-neutral-200">
      <h1 className="text-3xl font-bold text-white">Follow-ups</h1>
      <p className="mt-3 mb-8 text-neutral-400">
        What each side agreed to do after your meetings. Tick things off as they happen, and draft a reminder when the other side
        is late.
      </p>
      <FollowUpList />
    </main>
  );
}
