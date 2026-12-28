import "../analysis.css";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAnalysis } from "@/lib/site-analysis";
import AnalysisReport from "../../components/AnalysisReport";
import AnalysisWait from "../../components/AnalysisWait";

// The free website analysis report: public, opened from the link in the email (the id is the key).
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Website analysis | DigitalRyze", robots: { index: false, follow: false } };

export default async function AnalysisPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const row = await getAnalysis(id);
  if (!row) notFound();
  const cta = process.env.ANALYSIS_CTA_URL || "https://digitalryze.com";
  return (
    <div className="an">
      <header className="an-top">
        <div className="an-wrap an-top-row">
          <a className="an-logo" href="https://digitalryze.com">Digital<span>RYZE</span></a>
          <span className="an-top-sub">Free website analysis{row.data ? ` · ${new Date(row.data.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}</span>
          <a className="an-btn an-top-cta" href={cta}>Book a free strategy call</a>
        </div>
      </header>
      {row.status === "ready" && row.data
        ? <AnalysisReport data={row.data} name={row.name} cta={cta} />
        : <AnalysisWait domain={row.domain} step={row.step} failed={row.status === "failed" ? row.error ?? "Something went wrong." : null} />}
    </div>
  );
}
