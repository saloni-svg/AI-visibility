"use client";

import { useState } from "react";
import type { AnalysisData } from "@/lib/site-analysis";

const SHOWN = 5; // rows shown per list; the full list comes with a call
const fmt = (n: number) => n.toLocaleString("en");
const pathOf = (url: string) => { try { const u = new URL(url); return u.pathname === "/" ? "Home page" : u.pathname; } catch { return url; } };
const band = (s: number) => (s >= 80 ? "Good" : s >= 60 ? "Fair" : "Needs work");
const diffLabel = (d: number | null) => (d == null ? "–" : `${d} · ${d < 30 ? "Easy" : d < 60 ? "Medium" : "Hard"}`);

type Tab = "wins" | "gaps" | "issues";

export default function AnalysisReport({ data: d, name, cta }: { data: AnalysisData; name: string | null; cta: string }) {
  const [tab, setTab] = useState<Tab>(d.quickWins.length ? "wins" : d.gaps.length ? "gaps" : "issues");
  const issues = d.issues.filter((i) => i.severity !== "low");
  const counts = { high: d.issues.filter((i) => i.severity === "high").length, medium: d.issues.filter((i) => i.severity === "medium").length, low: d.issues.filter((i) => i.severity === "low").length };
  const tabs: { key: Tab; label: string; total: number }[] = [
    { key: "wins", label: "Quick wins", total: d.quickWins.length },
    { key: "gaps", label: "Competitor gaps", total: d.gaps.length },
    { key: "issues", label: "SEO issues", total: d.issues.length },
  ];
  const rows: { tag: string; tone: "high" | "medium" | "info"; text: React.ReactNode }[] =
    tab === "wins" ? d.quickWins.map((q) => ({ tag: q.position <= 10 ? "Page 1" : "Page 2", tone: "info", text: <><a href={q.url} target="_blank" rel="noreferrer nofollow">{pathOf(q.url)}</a> is #{q.position} for <strong>“{q.keyword}”</strong> ({fmt(q.volume)} searches a month). {q.tip}</> }))
    : tab === "gaps" ? d.gaps.map((g) => ({ tag: "Missing", tone: "medium", text: <>{g.competitor} is #{g.position} for <strong>“{g.keyword}”</strong> ({fmt(g.volume)} searches a month). You don’t rank for it yet.</> }))
    : d.issues.map((i) => ({ tag: i.severity === "high" ? "High" : i.severity === "medium" ? "Medium" : "Low", tone: i.severity === "high" ? "high" : i.severity === "medium" ? "medium" : "info", text: <><strong>{i.title}.</strong> {i.text} <span className="an-muted">Fix: {i.fix}</span></> }));
  const total = tabs.find((t) => t.key === tab)!.total;
  const max = Math.max(1, ...(d.organic?.positions.map((p) => p.count) ?? [1]));

  return (
    <main className="an-wrap an-main">
      <section className="an-hero">
        <span className="an-eyebrow">Website analysis</span>
        <h1>{d.domain}</h1>
        <p>{name ? `Prepared for ${name}. ` : ""}How the site shows up on Google and in AI answers, and what to fix first.</p>
      </section>

      <section className="an-stats">
        <div className="an-card an-score">
          <div><span className="an-label">SEO health score</span><span className="an-big">{d.score ?? "–"}</span><span className="an-small">{d.score != null ? `out of 100 · ${band(d.score)}` : "couldn’t check"}</span></div>
          {d.score != null && (
            <svg width="96" height="56" viewBox="0 0 96 56" role="img" aria-label={`Score ${d.score} of 100`}>
              <path d="M8 50 A40 40 0 0 1 88 50" fill="none" stroke="#E6EAF2" strokeWidth="10" strokeLinecap="round" />
              <path d="M8 50 A40 40 0 0 1 88 50" fill="none" stroke="#1E4FE0" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(d.score / 100) * 125.7} 126`} />
            </svg>
          )}
        </div>
        <div className="an-card"><span className="an-label">Organic traffic / month</span><span className="an-big">{d.organic ? fmt(d.organic.traffic) : "–"}</span><span className="an-small">estimated visits from Google</span></div>
        <div className="an-card"><span className="an-label">Keywords ranking</span><span className="an-big">{d.organic ? fmt(d.organic.keywords) : "–"}</span><span className="an-small">in Google’s top 100</span></div>
        <div className="an-card"><span className="an-label">SEO issues found</span><span className="an-big">{issues.length}</span><span className="an-small">{counts.high} high · {counts.medium} medium · {counts.low} low</span></div>
        <div className="an-card"><span className="an-label">AI visibility</span><span className="an-big">{d.ai ? `${d.ai.share}%` : "–"}</span><span className="an-small">{d.ai ? `named in ${d.ai.mentions} of ${d.ai.answers} AI answers` : "couldn’t check"}</span></div>
      </section>

      <div className="an-cols">
        <aside className="an-side">
          {d.business ? (
            <>
              <div className="an-card"><span className="an-label">Business</span><strong className="an-name">{d.business.name}</strong><span className="an-muted">{d.business.type}</span></div>
              <div className="an-card"><strong>About the business</strong><ul>{d.business.about.map((a) => <li key={a}>{a}</li>)}</ul></div>
              <div className="an-card"><strong>Target customers</strong><p>{d.business.customers}</p></div>
              <div className="an-card"><strong>Strengths</strong><p>{d.business.strengths}</p></div>
              <p className="an-note">Summary written by AI from the website’s own pages.</p>
            </>
          ) : <div className="an-card"><strong>About the business</strong><p className="an-muted">We couldn’t read enough of the website to describe the business.</p></div>}
        </aside>

        <div className="an-body">
          {d.organic && (
            <section className="an-card an-chart">
              <div><h2>Where your keywords rank today</h2><p className="an-muted">Number of keywords in each Google position range</p></div>
              <div className="an-bars">
                {d.organic.positions.map((p) => (
                  <div key={p.label} className="an-bar-col">
                    <span className="an-bar-n">{fmt(p.count)}</span>
                    <div className="an-bar" style={{ height: `${Math.max(2, (p.count / max) * 160)}px` }} />
                  </div>
                ))}
              </div>
              <div className="an-bar-labels">{d.organic.positions.map((p) => <span key={p.label}>{p.label}</span>)}</div>
              {d.organic.positions[2].count > 0 && <p className="an-tip">{fmt(d.organic.positions[2].count)} keywords sit on pages 2–5. Moving them to page 1 is the fastest way to more traffic.</p>}
            </section>
          )}

          <section className="an-sec">
            <h2>Next actions for your website</h2>
            <div className="an-tabs" role="tablist">
              {tabs.map((t) => (
                <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={tab === t.key ? "is-on" : ""} onClick={() => setTab(t.key)}>{t.label} ({t.total})</button>
              ))}
            </div>
            <div className="an-card an-list">
              {rows.length === 0 && <p className="an-row an-muted">Nothing found here.</p>}
              {rows.slice(0, SHOWN).map((r, i) => (
                <div key={i} className="an-row"><span className={`an-tag is-${r.tone}`}>{r.tag}</span><span>{r.text}</span></div>
              ))}
              {total > SHOWN && (
                <div className="an-row an-more"><span className="an-muted">Showing {SHOWN} of {total}. Your full action plan comes with a free call.</span><a href={cta}>See the full list →</a></div>
              )}
            </div>
          </section>

          {d.keywords.length > 0 && (
            <section className="an-sec">
              <h2>Top keywords to track</h2>
              <div className="an-table-box">
                <table className="an-table">
                  <thead><tr><th scope="col" style={{ width: "46%" }}>Keyword</th><th scope="col" style={{ width: "18%" }} className="r">Your position</th><th scope="col" style={{ width: "18%" }} className="r">Searches / month</th><th scope="col" style={{ width: "18%" }} className="r">Difficulty</th></tr></thead>
                  <tbody>
                    {d.keywords.map((k) => (
                      <tr key={k.keyword}><td>{k.keyword}</td><td className="r">{k.position ? `#${k.position}` : <span className="an-muted">Not ranking</span>}</td><td className="r">{fmt(k.volume)}</td><td className="r">{diffLabel(k.difficulty)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {d.ai && (
            <section className="an-card an-ai">
              <div><h2>Visibility in AI answers</h2><p className="an-muted">We asked {d.ai.platforms.join(", ")} {d.ai.asked} questions your customers might ask. Share of answers that name each business:</p></div>
              <div className="an-ai-rows">
                {d.ai.brands.map((b) => (
                  <div key={b.name} className="an-ai-row">
                    <span className={b.you ? "an-you" : ""}>{b.name}</span>
                    <div className="an-track"><div className={b.you ? "an-fill is-you" : "an-fill"} style={{ width: `${b.share}%` }} /></div>
                    <span className="an-pct">{b.share}%</span>
                  </div>
                ))}
              </div>
              <div className="an-lock">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#4A5668" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
                <span>See which questions you’re missing from, and what each AI says about you, on a free call.</span>
                <a href={cta}>Unlock</a>
              </div>
            </section>
          )}
        </div>
      </div>

      <section className="an-cta">
        <div><h2>Want us to fix these for you?</h2><p>Book a free 30-minute call. We’ll walk through this report and give you a 90-day plan for Google and AI search.</p></div>
        <a className="an-btn an-btn-lg" href={cta}>Book my free call</a>
      </section>
      <p className="an-foot">Figures are estimates from Google search data and AI checks run on {new Date(d.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}. © DigitalRyze</p>
    </main>
  );
}
