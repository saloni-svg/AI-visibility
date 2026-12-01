import "@fontsource-variable/schibsted-grotesk";
import "./globals.css";
import "./ryzeiq.css";
import "./signal.css";
import { Inter, JetBrains_Mono } from "next/font/google";

// Inter for headings, numbers, body and UI; JetBrains Mono for small labels, timestamps and counts.
const body = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-mono", display: "swap" });

export const metadata = {
  title: "RyzeIQ",
  description: "RyzeIQ by DigitalRyze: Google rankings, Search Console data and AI visibility, with AI agents that plan your SEO.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth" className={`${body.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
