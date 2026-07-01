import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Negotiation Copilot",
    template: "%s | Negotiation Copilot",
  },
  description:
    "AI-powered negotiation assistant — pre-meeting research, live tactical coaching, and post-meeting debrief.",
  keywords: ["negotiation", "AI", "deal making", "strategy", "copilot"],
  authors: [{ name: "Negotiation Copilot" }],
  openGraph: {
    title: "Negotiation Copilot",
    description: "AI-powered negotiation assistant for high-stakes deals.",
    type: "website",
  },
};

import { MeetingProvider } from "@/lib/context/MeetingContext";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <MeetingProvider>{children}</MeetingProvider>
      </body>
    </html>
  );
}
