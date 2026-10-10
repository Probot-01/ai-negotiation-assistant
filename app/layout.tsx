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
import SiteHeader from "@/components/SiteHeader";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:text-black">
          Skip to content
        </a>
        <MeetingProvider>
          <SiteHeader />
          <div id="main-content">{children}</div>
        </MeetingProvider>
      </body>
    </html>
  );
}
