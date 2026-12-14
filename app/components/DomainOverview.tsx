"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { CountryCode } from "@/lib/countries";
import type { DomainExtras, DomainReport } from "@/lib/domain-overview";
import { loadDomainSection, researchDomain } from "../(dashboard)/actions";
import { fmtDay, fmtMonth } from "./format";
import Icon from "./Icon";
import { friendlyProblems } from "./format";
import { HBars, Ring, StackRows } from "./MiniCharts";
import TrendChart from "./TrendChart";

type Country = { code: CountryCode; name: string; flag: string };

const num = (v: number | null | undefined) => (v == null ? "n/a" : Math.round(v).toLocaleString("en-US"));
const compact = (v: number | null | undefined) => {
  if (v == null) return "n/a";
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(1).replace(/\.0$/, "")}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, "")}K`;
  return String(Math.round(v));
};
const money = (v: number | null | undefined) => (v == null ? "n/a" : `$${compact(v)}`);
const flagOf = (code: string) => (/^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "🌐");
const regionName = (() => {
  let names: Intl.DisplayNames | null = null;
  try { names = new Intl.DisplayNames(["en"], { type: "region" }); } catch { /* old browser: show the code */ }
  return (code: string) => names?.of(code) ?? code;
})();
const shortUrl = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "") || "/";
const INTENT_COLOR: Record<string, string> = { informational: "var(--c4)", commercial: "var(--c1)", transactional: "var(--c2)", navigational: "var(--c3)", unknown: "var(--baseline)" };
const STAGES = ["Reading organic traffic and keywords", "Finding competitors and top pages", "Checking backlinks and anchors", "Adding Google Keyword Planner volume and CPC"];

export default function DomainOverview({ domain, country, countries, initial, saved, extras, recent }: {
  domain: string; country: CountryCode; countries: Country[]; initial: DomainReport | null; saved: boolean; stale: boolean;
  extras: DomainExtras; recent: { domain: string; country: CountryCode }[];
}) {
  const router = useRouter();
  const [input, setInput] = useState(domain);
  const [cc, setCc] = useState<CountryCode>(country);
  const [report, setReport] = useState<DomainReport | null>(initial);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(0);
  const [error, setError] = useState("");
  const [savedOk, setSavedOk] = useState(saved);
  const started = useRef(false);

  async function run(d: string, c: CountryCode) {
    setBusy(true); setError(""); setStage(0);
    const timer = setInterval(() => setStage((s) => Math.min(s + 1, STAGES.length - 1)), 6000);
    const r = await researchDomain(d, c);
    clearInterval(timer);
    setBusy(false);
    if ("error" in r) return setError(r.error);
    setReport(r.report); setSavedOk(r.saved);
    router.refresh();
  }

  // First visit for a domain and country: fetch it straight away.
  useEffect(() => {
    if (!started.current && domain && !initial) { started.current = true; run(domain, country); }
  }, [domain, country, initial]); // eslint-disable-line react-hooks/exhaustive-deps

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const d = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#\s]/)[0];
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) return setError("Enter a domain, like example.com");
    setError("");
    if (d === domain && cc === country) return run(d, cc);
    router.push(`/domain?domain=${encodeURIComponent(d)}&country=${cc}`);
  }

  return (
    <>
      <form className="card do-search" onSubmit={submit} noValidate>
        <label className="sr-only" htmlFor="do-domain">Domain</label>
        <input id="do-domain" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Enter a domain, like example.com" autoComplete="off" />
        <label className="sr-only" htmlFor="do-country">Country</label>
        <select id="do-country" value={cc} onChange={(e) => setCc(e.target.value as CountryCode)}>
          {countries.map((c) => <option key={c.code} value={c.code}>{c.flag} {c.name}</option>)}
        </select>
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Analyzing…" : "Analyze"}</button>
      </form>
      {recent.length > 0 && (
        <nav className="kw-recent" aria-label="Recent domains">
          <span className="note">Recent:</span>
          {recent.map((r) => (
            <Link key={`${r.domain}|${r.country}`} href={`/domain?domain=${r.domain}&country=${r.country}`} className="suggestion"
              aria-current={r.domain === domain && r.country === country ? "true" : undefined}>
              {r.domain} <span className="muted">{r.country}</span>
            </Link>
          ))}
        </nav>
      )}
      {error && <p className="field-error" role="alert">{error}</p>}

      {busy && (
        <section className="card do-progress" aria-live="polite">
          <span className="load-spin do-spin" aria-hidden="true" />
          <div>
            <b>Analyzing {input || domain}</b>
            <p className="note">{STAGES[stage]}… usually 20–40 seconds.</p>
          </div>
        </section>
      )}

      {!report && !busy && !domain && (
        <section className="card empty-state">
          <span className="empty-icon"><Icon name="globe" size={22} /></span>
          <h2>Look up any website</h2>
          <p className="note">Organic traffic, keywords, competitors, top pages, ads and backlinks for any domain, in any country.</p>
        </section>
      )}

      {report && <ReportView r={report} extras={report.domain === domain ? extras : { ai: null, gsc: null }} onRefresh={() => run(report.domain, report.country)} busy={busy} saved={savedOk}
        onLoad={async (section) => {
          const res = await loadDomainSection(report.domain, report.country, section).catch(() => ({ error: "RyzeIQ was just updated. Reload the page and try again." }));
          if ("error" in res) return res.error;
          setReport(res.report); return null;
        }} />}
    </>
  );
}

// A section that's bought only when opened (it's one of the priciest parts of the report).
function LoadSection({ label, note, onLoad }: { label: string; note: string; onLoad: () => Promise<string | null> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="do-later">
      <p className="note">{note}</p>
      <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={async () => { setBusy(true); setError(""); const e = await onLoad(); setBusy(false); if (e) setError(e); }}>{busy ? "Loading…" : label}</button>
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  );
}

function ReportView({ r, extras, onRefresh, busy, saved, onLoad }: { r: DomainReport; extras: DomainExtras; onRefresh: () => void; busy: boolean; saved: boolean; onLoad: (section: "trend" | "backlinks") => Promise<string | null> }) {
  const [allKw, setAllKw] = useState(false);
  const bl = r.backlinks;
  const posTotal = r.organic.positions.reduce((s, p) => s + p.count, 0);
  const intentTotal = r.intents.reduce((s, i) => s + i.keywords, 0);

  return (
    <div className="do-report">
      <p className="do-meta note">
        <span>{flagOf(r.country)} {regionName(r.country)}</span>
        <span>Data of {fmtDay(r.createdAt)}</span>
        <span>Estimates from DataForSEO{r.volumeSource ? "; search volume & CPC from Google Keyword Planner" : ""}</span>
        <button type="button" className="btn-secondary btn-small" onClick={onRefresh} disabled={busy}><Icon name="trend" size={14} /> Update data</button>
      </p>
      {r.notice && <p className="note do-warn">{r.notice}</p>}
      {!saved && <p className="note do-warn">Results aren&apos;t saved yet: run <code>supabase/migrations/0016_domain_overview.sql</code> in the Supabase SQL editor so they load instantly next time.</p>}

      {/* ---- Headline numbers ---- */}
      <section className="do-kpis">
        <div className="card do-kpi do-kpi-as">
          <span className="do-kpi-label">Authority score</span>
          <Ring value={r.authority ?? 0} total={100} label="" size={64} color="var(--you)" center={r.authority == null ? "n/a" : String(r.authority)} sub="of 100" />
          <span className="note">From backlinks, 0–100</span>
        </div>
        <Kpi label="Organic traffic" value={r.notice ? "n/a" : compact(r.organic.traffic)} sub={r.notice ? "Not available in this country" : `Traffic value ${money(r.organic.trafficCost)} / month`} />
        <Kpi label="Organic keywords" value={r.notice ? "n/a" : compact(r.organic.keywords)}
          sub={r.notice ? "Not available in this country" : <><span className="delta delta-up">+{compact(r.organic.moves.new)} new</span> <span className="delta delta-down">−{compact(r.organic.moves.lost)} lost</span></>} />
        <Kpi label="Paid keywords" value={r.notice ? "n/a" : compact(r.paid.keywords)} sub={r.notice ? "Not available in this country" : `Paid traffic ${compact(r.paid.traffic)} · ${money(r.paid.cost)}`} />
        <Kpi label="Backlinks" value={bl ? compact(bl.total) : "n/a"} sub={bl ? `${compact(bl.refDomains)} referring domains` : "Not available"} />
      </section>

      {(extras.ai || extras.gsc) && (
        <section className="do-extras">
          {extras.ai && (
            <Link href={`/?domain=${r.domain}`} className="card do-extra">
              <span className="do-extra-icon"><Icon name="sparkles" size={18} /></span>
              <div>
                <span className="do-kpi-label">AI visibility</span>
                <b>{extras.ai.score ?? 0}/100 <span className="muted">{extras.ai.band}</span></b>
                <span className="note">{extras.ai.mentions} mentions · {extras.ai.citations} citations in ChatGPT, Gemini, Perplexity and AI Overview</span>
              </div>
            </Link>
          )}
          {extras.gsc && (
            <Link href={`/seo?domain=${r.domain}`} className="card do-extra">
              <span className="do-extra-icon do-extra-good"><Icon name="check" size={18} /></span>
              <div>
                <span className="do-kpi-label">Real Google clicks (Search Console)</span>
                <b>{num(extras.gsc.clicks)} <span className="muted">clicks · {compact(extras.gsc.impressions)} impressions</span></b>
                <span className="note">{fmtDay(extras.gsc.from)} – {fmtDay(extras.gsc.to)}, your own data, not an estimate</span>
              </div>
            </Link>
          )}
        </section>
      )}

      {/* ---- Trend and countries ---- */}
      {/* Trend on its own row; countries below in two columns (no empty space beside a short list) */}
      <section className="do-rows">
        {!r.notice && <div className="card do-panel">
          <h2>Organic traffic trend</h2>
          <p className="note">Estimated monthly visits from Google, last 12 months.</p>
          {r.later?.trend ? (
            <LoadSection label="Show 12-month trend" note="The trend loads when you ask for it." onLoad={() => onLoad("trend")} />
          ) : r.trend.length > 1 ? (
            <TrendChart unit="count"
              series={[{ key: "organic", label: "Organic", color: "var(--you)" }, ...(r.trend.some((t) => t.paid) ? [{ key: "paid", label: "Paid", color: "var(--c3)" }] : [])]}
              points={r.trend.map((t) => ({ label: fmtMonth(t.month), byProvider: { organic: t.traffic, paid: t.paid } }))} />
          ) : <p className="note do-empty">Not enough history for a trend.</p>}
        </div>}
        <div className="card do-panel do-countries">
          <h2>Distribution by country</h2>
          <p className="note">Estimated organic traffic per country.</p>
          {r.byCountry.length ? (
            <HBars color="var(--c1)" format={compact} rows={r.byCountry.slice(0, 8).map((c) => ({ label: `${flagOf(c.code)} ${regionName(c.code)}`, value: c.traffic, title: `${regionName(c.code)}: ${num(c.traffic)} visits, ${num(c.keywords)} keywords` }))} />
          ) : <p className="note do-empty">No country data.</p>}
        </div>
      </section>

      {/* Organic research, competitors, top pages and ads: not available where Labs has no data. */}
      {!r.notice && (<>
      {/* ---- Organic research ---- */}
      <h2 className="do-section">Organic research</h2>
      {/* Similar-height cards share a row; the long table gets its own full-width row */}
      <section className="do-grid">
          <div className="card do-panel">
            <h2>Keywords by position</h2>
            <p className="note">{num(posTotal)} keywords in the top 100.</p>
            <HBars rows={r.organic.positions.map((p, i) => ({ label: p.label, value: p.count, color: ["var(--good)", "var(--you)", "var(--c1)", "var(--c4)", "var(--baseline)"][i] }))} format={compact} />
          </div>
          <div className="card do-panel">
            <h2>Keywords by intent</h2>
            <p className="note">Share of the top {num(intentTotal)} keywords.</p>
            <div className="do-intent-bar" role="img" aria-label="Keywords by intent">
              {r.intents.map((i) => <span key={i.intent} style={{ flex: i.keywords, background: INTENT_COLOR[i.intent] ?? "var(--baseline)" }} title={`${i.intent}: ${i.keywords}`} />)}
            </div>
            <ul className="do-intents">
              {r.intents.map((i) => (
                <li key={i.intent}><i className="do-dot" style={{ background: INTENT_COLOR[i.intent] ?? "var(--baseline)" }} />{i.intent}
                  <b>{intentTotal ? Math.round((i.keywords / intentTotal) * 100) : 0}%</b><span className="muted">{compact(i.traffic)} visits</span></li>
              ))}
            </ul>
          </div>
      </section>
        <div className="card do-panel do-table-panel">
          <div className="do-panel-head">
            <div><h2>Top organic keywords <span className="muted">({num(r.organic.keywords)})</span></h2>
              <p className="note">By estimated traffic. Volume and CPC from Google Keyword Planner.</p></div>
          </div>
          {r.topKeywords.length ? (
            <div className="do-table-wrap">
              <table className="do-table">
                <thead><tr><th>Keyword</th><th className="num">Pos.</th><th className="num">Volume</th><th className="num">CPC</th><th className="num">Traffic</th></tr></thead>
                <tbody>
                  {(allKw ? r.topKeywords : r.topKeywords.slice(0, 10)).map((k) => (
                    <tr key={k.keyword + k.url}>
                      <td>
                        <span className="do-kw"><i className="do-dot" style={{ background: INTENT_COLOR[k.intent ?? "unknown"] }} title={k.intent ?? "unknown intent"} />{k.keyword}</span>
                        <a href={k.url} target="_blank" rel="noreferrer" className="url do-sub" title={k.url}>{shortUrl(k.url)}</a>
                      </td>
                      <td className="num">{k.position}{k.change === "new" ? <span className="do-chg do-new">new</span> : k.change === "up" ? <span className="do-chg do-up">▲</span> : k.change === "down" ? <span className="do-chg do-down">▼</span> : null}</td>
                      <td className="num">{k.volume == null ? "n/a" : compact(k.volume)}</td>
                      <td className="num">{k.cpc == null ? "n/a" : `$${k.cpc.toFixed(2)}`}</td>
                      <td className="num"><b>{compact(k.traffic)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {r.topKeywords.length > 10 && <button type="button" className="show-more" onClick={() => setAllKw(!allKw)}>{allKw ? "Show top 10" : `Show top ${r.topKeywords.length}`}</button>}
            </div>
          ) : <p className="note do-empty">No ranking keywords found in this country.</p>}
        </div>


      {/* ---- Competitors: map row, then the table ---- */}
        <div className="card do-panel do-map-wide">
          <h2>Competitive positioning map</h2>
          <p className="note">Keywords (across) vs. traffic (up). Bubble size: keywords in common.</p>
          <PositionMap r={r} />
        </div>
        <div className="card do-panel do-table-panel">
          <div className="do-panel-head"><div><h2>Main organic competitors</h2><p className="note">Sites ranking for the same keywords.</p></div></div>
          {r.competitors.length ? (
            <table className="do-table">
              <thead><tr><th>Competitor</th><th className="num">Common keywords</th><th className="num">Keywords</th><th className="num">Traffic</th></tr></thead>
              <tbody>
                {r.competitors.map((c) => (
                  <tr key={c.domain}>
                    <td><Link href={`/domain?domain=${c.domain}&country=${r.country}`} className="url">{c.domain}</Link></td>
                    <td className="num">
                      <span className="do-inline-bar"><span style={{ width: `${(c.common / Math.max(1, ...r.competitors.map((x) => x.common))) * 100}%` }} /></span>{compact(c.common)}
                    </td>
                    <td className="num">{compact(c.keywords)}</td>
                    <td className="num">{compact(c.traffic)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="note do-empty">No competitors found.</p>}
        </div>


      {/* ---- Top pages ---- */}
      {r.topPages.length > 0 && (
        <section className="card do-panel do-table-panel">
          <div className="do-panel-head"><div><h2>Top pages</h2><p className="note">Pages bringing the most organic traffic.</p></div></div>
          <table className="do-table">
            <thead><tr><th>Page</th><th className="num">Keywords</th><th className="num">Traffic</th><th className="do-share-col">Share of traffic</th></tr></thead>
            <tbody>
              {r.topPages.map((p) => (
                <tr key={p.url}>
                  <td><a href={p.url} target="_blank" rel="noreferrer" className="url" title={p.url}>{shortUrl(p.url)}</a></td>
                  <td className="num">{compact(p.keywords)}</td>
                  <td className="num"><b>{compact(p.traffic)}</b></td>
                  <td className="do-share-col"><span className="do-inline-bar do-inline-wide"><span style={{ width: `${r.organic.traffic ? Math.min(100, (p.traffic / r.organic.traffic) * 100) : 0}%` }} /></span>
                    {r.organic.traffic ? `${((p.traffic / r.organic.traffic) * 100).toFixed(1)}%` : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* ---- Advertising ---- */}
      <h2 className="do-section">Advertising research</h2>
      {r.paidKeywords.length ? (
        <section className="do-grid do-grid-wide">
          <div className="card do-panel do-table-panel">
            <div className="do-panel-head"><div><h2>Paid keywords <span className="muted">({num(r.paid.keywords)})</span></h2><p className="note">Keywords this site runs Google Ads on.</p></div></div>
            <table className="do-table">
              <thead><tr><th>Keyword</th><th className="num">Ad position</th></tr></thead>
              <tbody>{r.paidKeywords.slice(0, 10).map((k) => <tr key={k.keyword + k.url}><td>{k.keyword}</td><td className="num">{k.position}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="card do-panel">
            <h2>Sample ads</h2>
            <div className="do-ads">
              {r.paidKeywords.filter((k) => k.title).slice(0, 3).map((k) => (
                <article key={k.keyword + k.title} className="do-ad">
                  <span className="do-ad-tag">Sponsored · {shortUrl(k.url).split("/")[0]}</span>
                  <b>{k.title}</b>
                  <p>{k.description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>
      ) : (
        <section className="card do-panel do-none">
          <Icon name="search" size={20} />
          <div><b>No Google Ads found</b><p className="note">This site isn&apos;t running search ads in {regionName(r.country)} that DataForSEO has seen.</p></div>
        </section>
      )}

      </>)}

      {/* ---- Backlinks ---- */}
      <h2 className="do-section">Backlinks</h2>
      {bl ? (
        <>
          <section className="do-kpis do-kpis-4">
            <Kpi label="Backlinks" value={compact(bl.total)} sub={`${compact(bl.refPages)} linking pages`} />
            <Kpi label="Referring domains" value={compact(bl.refDomains)} sub={bl.firstSeen ? `First link seen ${fmtDay(bl.firstSeen)}` : ""} />
            <Kpi label="Follow links" value={bl.refPages ? `${Math.round(((bl.refPages - bl.refPagesNofollow) / bl.refPages) * 100)}%` : "n/a"} sub={`${compact(bl.refPagesNofollow)} nofollow pages`} />
            <Kpi label="Spam score" value={bl.spamScore != null ? `${bl.spamScore}%` : "n/a"} sub="Share of links from spammy sites (lower is better)" />
          </section>
          {bl.history.length === 0 && r.later?.backlinks ? (
            <div className="card do-panel">
              <h2>Backlink details</h2>
              <LoadSection label="Show backlink details" note="Referring domains trend, top anchors and strongest referring domains load when you ask for them." onLoad={() => onLoad("backlinks")} />
            </div>
          ) : (<>
            <div className="card do-panel">
              <h2>Referring domains trend</h2>
              <p className="note">Websites linking to {r.domain}, by month.</p>
              {bl.history.length > 1 ? (
                <TrendChart unit="count" series={[{ key: "ref", label: "Referring domains", color: "var(--c1)" }]}
                  points={bl.history.map((h) => ({ label: fmtMonth(h.month), byProvider: { ref: h.refDomains } }))} />
              ) : <p className="note do-empty">No history yet.</p>}
            </div>
          <section className="do-grid">
            <div className="card do-panel do-table-panel">
              <div className="do-panel-head"><div><h2>Top anchors</h2><p className="note">The link text other sites use.</p></div></div>
              <table className="do-table">
                <thead><tr><th>Anchor</th><th className="num">Domains</th><th className="num">Backlinks</th></tr></thead>
                <tbody>{bl.anchors.map((a) => <tr key={a.anchor}><td className="do-wrap">{a.anchor}</td><td className="num">{compact(a.refDomains)}</td><td className="num">{compact(a.backlinks)}</td></tr>)}</tbody>
              </table>
            </div>
            <div className="card do-panel do-table-panel">
              <div className="do-panel-head"><div><h2>Strongest referring domains</h2><p className="note">Linking sites with the highest authority.</p></div></div>
              <table className="do-table">
                <thead><tr><th>Domain</th><th className="num">Authority</th><th className="num">Backlinks</th></tr></thead>
                <tbody>{bl.referringDomains.map((d) => <tr key={d.domain}><td className="do-wrap">{d.domain}</td><td className="num"><b>{d.authority ?? "–"}</b></td><td className="num">{compact(d.backlinks)}</td></tr>)}</tbody>
              </table>
            </div>
          </section>
          </>)}
            <div className="card do-panel do-linktypes">
              <h2>Link types</h2>
              <p className="note">Follow vs. nofollow linking domains, and top domain endings.</p>
              <StackRows keys={[{ key: "follow", label: "Follow", color: "var(--good)" }, { key: "nofollow", label: "Nofollow", color: "var(--baseline)" }]}
                rows={[{ label: "Referring domains", parts: { follow: Math.max(0, bl.refDomains - bl.refDomainsNofollow), nofollow: bl.refDomainsNofollow } }]} />
              <div style={{ marginTop: 16 }}>
                <HBars rows={bl.tlds.map((t) => ({ label: t.tld, value: t.count }))} format={compact} />
              </div>
            </div>
        </>
      ) : (
        <section className="card do-panel do-none"><Icon name="link" size={20} /><div><b>Backlink data unavailable</b><p className="note">The backlinks lookup failed; try Update data.</p></div></section>
      )}

      {r.problems.length > 0 && <p className="note do-problems">Some data couldn&apos;t be loaded: {friendlyProblems(r.problems).join(" · ")}</p>}
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="card do-kpi">
      <span className="do-kpi-label">{label}</span>
      <span className="do-kpi-value">{value}</span>
      {sub && <span className="note do-kpi-sub">{sub}</span>}
    </div>
  );
}

// Scatter of the domain and its competitors: keywords (log scale, across) vs. traffic (log, up).
function PositionMap({ r }: { r: DomainReport }) {
  const pts = [
    { domain: r.domain, keywords: r.organic.keywords, traffic: r.organic.traffic, common: Math.max(1, ...r.competitors.map((c) => c.common)), you: true },
    ...r.competitors.slice(0, 8).map((c) => ({ ...c, you: false })),
  ].filter((p) => p.keywords > 0);
  if (pts.length < 2) return <p className="note do-empty">Not enough competitor data.</p>;
  const W = 460, H = 260, P = { l: 44, r: 16, t: 12, b: 30 };
  const lg = (v: number) => Math.log10(Math.max(1, v));
  const [x0, x1] = [Math.min(...pts.map((p) => lg(p.keywords))), Math.max(...pts.map((p) => lg(p.keywords)))];
  const [y0, y1] = [Math.min(...pts.map((p) => lg(p.traffic))), Math.max(...pts.map((p) => lg(p.traffic)))];
  const sx = (v: number) => P.l + ((lg(v) - x0) / Math.max(0.3, x1 - x0)) * (W - P.l - P.r);
  const sy = (v: number) => H - P.b - ((lg(v) - y0) / Math.max(0.3, y1 - y0)) * (H - P.t - P.b);
  const maxC = Math.max(...pts.map((p) => p.common));
  const colors = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)"];
  return (
    <div className="do-map">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Competitive positioning map">
        <line x1={P.l} y1={H - P.b} x2={W - P.r} y2={H - P.b} stroke="var(--baseline)" />
        <line x1={P.l} y1={P.t} x2={P.l} y2={H - P.b} stroke="var(--baseline)" />
        <text x={(W + P.l) / 2} y={H - 8} textAnchor="middle" className="do-axis">Organic keywords →</text>
        <text x={12} y={(H - P.b) / 2} textAnchor="middle" className="do-axis" transform={`rotate(-90 12 ${(H - P.b) / 2})`}>Organic traffic →</text>
        {pts.map((p, i) => {
          const rad = 7 + (p.common / maxC) * 16;
          return (
            <g key={p.domain}>
              <circle cx={sx(p.keywords)} cy={sy(p.traffic)} r={rad} fill={p.you ? "var(--you)" : colors[i % colors.length]} fillOpacity={p.you ? 0.85 : 0.35} stroke={p.you ? "var(--you)" : colors[i % colors.length]}>
                <title>{`${p.domain}: ${num(p.keywords)} keywords, ${num(p.traffic)} visits`}</title>
              </circle>
            </g>
          );
        })}
      </svg>
      <ul className="do-map-legend">
        {pts.map((p, i) => (
          <li key={p.domain}><i style={{ background: p.you ? "var(--you)" : colors[i % colors.length] }} />{p.domain}{p.you && <span className="badge badge-you">You</span>}</li>
        ))}
      </ul>
    </div>
  );
}
