import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Live Meeting | Negotiation Copilot",
  description: "Real-time negotiation assistant — live transcript analysis, tactical suggestions, and counterparty intent detection.",
};

export default function MeetingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
