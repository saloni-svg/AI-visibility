import "@fontsource-variable/schibsted-grotesk";
import "./globals.css";
import "./ryzeiq.css";
import "./brand.css";
import { Inter } from "next/font/google";

// Inter everywhere, like digitalryze.com (headings, numbers and body text).
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata = {
  title: "RyzeIQ",
  description: "RyzeIQ by DigitalRyze: Google rankings, Search Console data and AI visibility, with AI agents that plan your SEO.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth" className={inter.variable}>
      <body>{children}</body>
    </html>
  );
}
