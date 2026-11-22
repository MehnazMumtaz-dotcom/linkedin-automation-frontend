import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { SSEProvider } from "@/contexts/SSEContext";
import { EscalationNotifier } from "@/components/EscalationNotifier";
import { GlobalCronControls } from "@/components/GlobalCronControls";
import { GlobalNotificationCenter } from "@/components/GlobalNotificationCenter";
import { StorageInfo } from "@/components/StorageInfo";
import "./globals.css";

const inter = Inter({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "LinkedIn Automation Suite",
  description:
    "AI-powered LinkedIn prospecting: profile scraping, prospect research (Ceevee), buyer persona simulation (Cara) and inbox management with human escalation (Cindy).",
  keywords: ["LinkedIn", "prospecting", "scraper", "prospect research", "buyer persona", "inbox automation"],
  openGraph: {
    title: "LinkedIn Automation Suite",
    description: "Research, understand and manage LinkedIn prospects with AI and human-in-the-loop control",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${inter.variable} ${jetbrainsMono.variable} antialiased`}
        suppressHydrationWarning
      >
        <SSEProvider>
          <EscalationNotifier />
          <GlobalCronControls />
          <GlobalNotificationCenter />
          <StorageInfo />
          {children}
        </SSEProvider>
      </body>
    </html>
  );
}
