"use client";

import Link from "next/link";
import { useState } from "react";
import { COUNTRIES, COUNTRY_CODES } from "@/lib/countries";
import type { Overview } from "@/lib/overview";
import CountriesEditor from "./CountriesEditor";
import { DarkGlowCard, EyebrowBadge, PastelStatCard, PillButton, ProgressRow, SegmentedTabs, SegmentMeter, StatusPill, Tick } from "./brand";
import Icon, { type IconName } from "./Icon";
import InsightsButton from "./InsightsButton";
import PlatformSelect from "./PlatformSelect";
import RunPicker from "./RunPicker";
import ReportActions from "./ReportActions";
import Sparkline from "./Sparkline";
import TrendChart from "./TrendChart";

type Data = Extract<Overview, { state: "ok" }>;
type Params = { country: string; platform: string; tab: string; dist: string };

const pct = (v: number) => `${(v * 100).toFixed(1).replace(/\.0$/, "")}%`;
const compact = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K` : String(n));
const INTENTS = ["informational", "commercial", "transactional", "navigational"] as const;
const INTENT_COLORS = { informational: "var(--c4)", commercial: "var(--c1)", transactional: "var(--c2)", navigational: "var(--c3)" };
const SOURCE_COLORS: Record<string, string> = { openai: "var(--openai)", ai_overview: "var(--c4)", gemini: "var(--gemini)", perplexity: "var(--perplexity)" };
// Engine colours and icons in the distribution (digitalryze.com palette).
const ENGINE_COLOR: Record<string, string> = { openai: "#3F45CF", gemini: "#E0A526", ai_overview: "#0B0B10", perplexity: "#5FAE58" };
const ENGINE_ICON: Record<string, IconName> = { openai: "message", gemini: "sparkles", ai_overview: "search", perplexity: "globe" };
const TABS = [
  { key: "performing", label: "Your performing topics" },
  { key: "topic-opportunities", label: "Topic opportunities" },
  { key: "cited-sources", label: "Cited sources" },
  { key: "source-opportunities", label: "Source opportunities" },
  { key: "cited-pages", label: "Cited pages" },
];

function Delta({ value, prev }: { value: number; prev: number | null }) {
  if (prev === null || prev === value) return null;
  const change = prev === 0 ? null : Math.round(((value - prev) / prev) * 100);
  const up = value > prev;
  return <span className={`delta ${up ? "delta-up" : "delta-down"}`}>{change === null ? `+${value}` : `${up ? "+" : ""}${change}%`}</span>;
}

export default function OverviewView({
  data, domain, params: initial, platforms, shared = false,
}: { data: Data; domain: string; params: Params; platforms: { value: string; label: string }[]; shared?: boolean }) {
  // Tabs and toggles switch instantly in the browser; the URL is kept in sync so links still work.
  const [tab, setTabState] = useState(initial.tab);
  const [dist, setDistState] = useState(initial.dist);
  const params = { ...initial, tab, dist };
  const sync = (next: Partial<Params>) => {
    const url = new URL(window.location.href);
    for (const [k, v] of Object.entries(next)) {
      if (!v || v === "performing" || v === "mentions") url.searchParams.delete(k);
      else url.searchParams.set(k, v);
    }
    window.history.replaceState(null, "", url);
  };
  const setTab = (t: string) => { setTabState(t); sync({ tab: t }); };
  const setDist = (d: string) => { setDistState(d); sync({ dist: d }); };
  const q = (over: Partial<Params & { run: string }>) => {
    const p = { domain, run: data.run.id, country: params.country, platform: params.platform, tab: params.tab, dist: params.dist, ...over };
    return "/?" + Object.entries(p).filter(([, v]) => v && v !== "all" && v !== "performing" && v !== "mentions").map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join("&");
  };
  const filterQuery = `domain=${domain}&country=${params.country}&platform=${params.platform}`;
  const tabCounts: Record<string, number> = {
    performing: data.performingTopics.length,
    "topic-opportunities": data.topicOpportunities.length,
    "cited-sources": data.citedSources.length,
    "source-opportunities": data.sourceOpportunities.length,
    "cited-pages": data.citedPages.length,
  };
  const showPages = params.dist === "pages";
  const metricSeries = [
    { key: "mentions", label: "Mentions", color: "var(--you)" },
    { key: "citations", label: "Citations", color: "var(--perplexity)" },
    { key: "citedPages", label: "Cited pages", color: "var(--c3)" },
  ];

  const score = data.score ?? 0;
  const level = data.score === null ? "n/a" : score < 30 ? "Low" : score < 50 ? "Fair" : score < 70 ? "Good" : "Strong";
  const goTopics = (t: string) => { setTab(t); document.getElementById("topics")?.scrollIntoView({ behavior: "smooth" }); };

  return (
    <main className="dash ov-v7">
      {/* Dark glow hero: run, title, filters and the main actions */}
      <header className="page-header rz-hero">
        <div className="rz-hero-top">
          <p className="crumbs">Home <span aria-hidden="true">›</span> AI Analysis <span aria-hidden="true">›</span> Visibility overview</p>
          <div className="header-actions">
            <ReportActions kind="overview" domain={domain} shared={shared} title={`AI visibility overview - ${domain} - ${data.run.label}`} />
          </div>
        </div>
        {shared ? <SharedFilters data={data} params={params} platforms={platforms} /> : (
          <StatusPill><RunPicker runs={data.runs} value={data.run.id} query={filterQuery} /></StatusPill>
        )}
        <h1 className="rz-h1">AI Visibility for <span className="muted-strong">{domain}</span></h1>
        <p className="subtitle">How ChatGPT, Gemini, Perplexity and Google AI Overview talk about {domain}, from {data.answers} AI answers in this check.</p>
        {!shared && (
          <div className="rz-hero-filters">
            <SegmentedTabs label="Country" items={[
              { href: q({ country: "all" }), label: "🌐 Worldwide", active: params.country === "all" },
              ...data.countryOptions.map((c) => ({ href: q({ country: c.code }), label: <>{c.flag} {c.name}</>, active: params.country === c.code })),
            ]} />
            <CountriesEditor
              domain={domain}
              selected={data.countryOptions.map((c) => c.code)}
              options={COUNTRY_CODES.map((code) => ({ code, name: COUNTRIES[code].name, flag: COUNTRIES[code].flag }))}
            />
            <PlatformSelect value={params.platform} options={platforms} query={`domain=${domain}&country=${params.country}`} />
          </div>
        )}
        {!shared && (
          <div className="rz-hero-ctas">
            <PillButton href={`/analyze?domain=${domain}&force=1`}>Run New Check</PillButton>
            <PillButton href={`/competitors?domain=${domain}`} variant="secondary">Competitor Research</PillButton>
          </div>
        )}
      </header>

      {/* Snapshot: score and the three counts */}
      <section id="summary" className="rz-section">
        <EyebrowBadge>Snapshot</EyebrowBadge>
        <h2 className="rz-h2">How AI Sees <em>Your Brand</em></h2>
        <div className="rz-stats">
          <DarkGlowCard as="article" className="rz-score">
            <div className="rz-score-head">
              <h3>AI Visibility</h3>
              <span className={`rz-level rz-level-${level.toLowerCase().replace("/", "")}`}>{level}</span>
            </div>
            <p className="rz-score-num">{data.score ?? "–"}<span>/100</span></p>
            <SegmentMeter value={score} label={`AI visibility score: ${score} out of 100`} />
            <p className="rz-score-note">{data.scoreNote}</p>
          </DarkGlowCard>
          <PastelStatCard tone="periwinkle" title="Mentions" definition="AI answers that name your brand."
            value={data.metrics.mentions.value} extra={<Delta value={data.metrics.mentions.value} prev={data.metrics.mentions.prev} />} />
          <PastelStatCard tone="mustard" title="Citations" definition={`Links to ${domain} inside AI answers.`}
            value={data.metrics.citations.value} extra={<Delta value={data.metrics.citations.value} prev={data.metrics.citations.prev} />} />
          <PastelStatCard tone="sage" title="Cited Pages" definition="Different pages of your site that AI linked to."
            value={data.metrics.citedPages.value} extra={<Delta value={data.metrics.citedPages.value} prev={data.metrics.citedPages.prev} />} />
        </div>
        {data.trend.length < 2 ? (
          <p className="rz-dashed">
            <Icon name="trend" size={16} /> Your trend line appears after a second check.
            {!shared && <Link href={`/analyze?domain=${domain}&force=1`}>Run another check →</Link>}
          </p>
        ) : (
          <div className="rz-card rz-trend">
            <div className="rz-card-head"><h2>Trend</h2></div>
            <TrendChart series={metricSeries} points={data.trend} unit="count" />
          </div>
        )}
      </section>

      {/* Distribution by AI source + What's next */}
      <div className="rz-row-75">
        <section id="distribution" className="rz-card rz-dist">
          <div className="rz-card-head">
            <h2>Distribution by AI Source</h2>
            <div className="seg" role="group" aria-label="Show">
              <button type="button" aria-pressed={!showPages} onClick={() => setDist("mentions")}>Mentions</button>
              <button type="button" aria-pressed={showPages} onClick={() => setDist("pages")}>Cited pages</button>
            </div>
          </div>
          {data.aiOverviewErrors.total > 0 && data.aiOverviewErrors.failed === data.aiOverviewErrors.total ? (
            <p className="field-error ov-notice ov-notice-error">
              AI Overview failed for every search: {data.aiOverviewErrors.message?.slice(0, 160)}. Run <code>npm run check:dataforseo</code> to test your DataForSEO login.
            </p>
          ) : data.aiOverviewErrors.failed > 0 ? (
            <p className="note ov-notice">
              {data.aiOverviewErrors.failed} of {data.aiOverviewErrors.total} Google searches failed on DataForSEO&apos;s side (temporary). The next check asks them again.
            </p>
          ) : data.distribution.some((d) => !d.available) ? (
            <p className="note ov-notice">n/a: no answers from this source in this check.</p>
          ) : null}
          <ul className="rz-progress-list">
            {data.distribution.map((d) => (
              <ProgressRow key={d.provider} name={d.label} color={ENGINE_COLOR[d.provider] ?? "#525252"} available={d.available}
                icon={<Icon name={ENGINE_ICON[d.provider] ?? "sparkles"} size={16} />}
                share={showPages ? d.pageShare : d.mentionShare} count={showPages ? d.pages : d.mentions} />
            ))}
          </ul>
          <p className="note rz-dist-note">{showPages ? "Share of your cited pages per AI source, and how many." : "Share of your mentions per AI source, and how many answers named you."}</p>
        </section>

        <DarkGlowCard id="next" className="rz-next">
          <div className="rz-card-head">
            <h2>What&apos;s Next?</h2>
            <InsightsButton domain={domain} runId={data.run.id} label={data.insights ? "Rewrite" : "Write recommendations"} />
          </div>
          {data.insights?.length ? (
            <ul className="rz-next-list">
              {data.insights.map((c) => (
                <li key={c.title}>
                  <Tick />
                  <div>
                    <h3>{c.title}</h3>
                    <p>{c.body}</p>
                    <button type="button" className="rz-arrow-link" onClick={() => goTopics(c.tab)}>{c.action} →</button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rz-muted">Recommendations are written after each check, from the topics and websites below.</p>
          )}
        </DarkGlowCard>
      </div>

      <section id="countries" className="rz-card rz-countries">
        <div className="rz-card-head"><h2>Mentions by Country</h2></div>
        {data.countries.every((c) => c.mentions === 0) ? (
          <div className="inline-empty">
            <Icon name="globe" />
            <span>No mentions in these countries yet. Add countries with <b>+ Countries</b>.</span>
          </div>
        ) : (
          <table className="ov-country-table">
            <thead>
              <tr><th>Country</th><th className="num">Share</th><th className="num">Mentions</th></tr>
            </thead>
            <tbody>
              {data.countries.map((c, i) => (
                <tr key={c.code}>
                  <td>{c.flag} {c.name}</td>
                  <td className="num">
                    <span className="ov-share">
                      <span className="ov-share-bar" aria-hidden="true"><span style={{ width: `${c.share * 100}%`, background: ["#3F45CF", "#5FAE58", "#E0A526", "#ee5238", "#525252"][i % 5] }} /></span>
                      {pct(c.share)}
                    </span>
                  </td>
                  <td className="num strong">{c.mentions}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section id="topics" className="topics-section">
        <EyebrowBadge>Topics</EyebrowBadge>
        <h2 className="rz-h2">Topics &amp; <em>Sources</em></h2>
        <div className="ov-topics">
        <div className="ov-vtabs" role="tablist" aria-label="Topics and sources" aria-orientation="vertical">
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={params.tab === t.key} onClick={() => setTab(t.key)}>
              <span>{t.label}</span>
              <span className="tab-count">{tabCounts[t.key]}</span>
            </button>
          ))}
        </div>

        <div className="card panel ov-topic-table">
          {params.tab === "performing" || params.tab === "topic-opportunities" ? (
            <TopicsTable
              topics={params.tab === "performing" ? data.performingTopics : data.topicOpportunities}
              opportunities={params.tab === "topic-opportunities"}
            />
          ) : params.tab === "cited-sources" ? (
            <SimpleTable
              empty="No websites were cited in these answers."
              head={["Website", "Answers citing it", "Answers that also name you"]}
              rows={data.citedSources.map((s) => [
                <>{s.domain}{s.isYou && <span className="badge badge-you">You</span>}</>,
                s.answers,
                s.withYou,
              ])}
            />
          ) : params.tab === "source-opportunities" ? (
            <SimpleTable
              empty="No gaps: every cited website also appears next to you."
              head={["Website", "Answers citing it", "Brands named instead of you"]}
              rows={data.sourceOpportunities.map((s) => [s.domain, s.answers, s.brands.join(", ")])}
            />
          ) : (
            <SimpleTable
              empty={`No page of ${domain} was cited in these answers.`}
              head={["Page", "Times cited", "Cited by"]}
              rows={data.citedPages.map((p) => [
                <a key={p.url} href={p.url} target="_blank" rel="noreferrer" className="url">{p.url.replace(/^https?:\/\/(www\.)?/, "")}</a>,
                p.count,
                p.sources.join(", "),
              ])}
            />
          )}
        </div>
        </div>
        <p className="note">
          AI volume: estimated monthly searches for each topic&apos;s keyword ({data.performingTopics.concat(data.topicOpportunities).find((t) => t.volume)?.volume?.source === "google" ? "Google search volume" : "AI search volume"}, DataForSEO).
          Intent:{" "}
          {INTENTS.map((i) => (
            <span key={i} className="intent-key"><span className="dot" style={{ background: INTENT_COLORS[i] }} />{i}</span>
          ))}
        </p>
      </section>
    </main>
  );
}

function TopicsTable({ topics, opportunities }: { topics: Data["performingTopics"]; opportunities: boolean }) {
  if (!topics.length) {
    return (
      <div className="inline-empty panel-body">
        <Icon name="list" />
        <span>{opportunities ? "No topic gaps: you appear in every topic." : "You aren't mentioned in any topic yet. See Topic opportunities."}</span>
      </div>
    );
  }
  return (
    <div className="table-scroll">
      <div className="topic-grid topic-head">
        <span>Topic</span>
        <span className={opportunities ? "" : "num"}>{opportunities ? "Brands named instead" : "Visibility"}</span>
        <span className="num">Mentions</span>
        <span className="num">AI volume</span>
        <span>Intent</span>
      </div>
      {topics.map((t) => {
        const totalIntent = Object.values(t.intents).reduce((s, n) => s + n, 0);
        return (
          <details key={t.name} className="topic-row">
            <summary className="topic-grid">
              <span className="topic-name"><Icon name="chevron" size={14} />{t.name}</span>
              {opportunities ? (
                <span className="topic-brands">{t.topBrands.length ? t.topBrands.map((b) => <span key={b} className="brand-chip">{b}</span>) : "–"}</span>
              ) : <span className="num"><b>{t.visibility}</b></span>}
              <span className="num">{t.mentions}<span className="muted">/{t.answers}</span></span>
              <span className="num volume">
                <Sparkline values={t.volume?.monthly ?? []} />
                <b>{t.volume ? compact(t.volume.volume) : "n/a"}</b>
              </span>
              <span className="intent-bar" title={INTENTS.filter((i) => t.intents[i]).map((i) => `${i}: ${t.intents[i]}`).join(", ")}>
                {INTENTS.map((i) => t.intents[i] > 0 && (
                  <span key={i} style={{ width: `${(t.intents[i] / Math.max(1, totalIntent)) * 100}%`, background: INTENT_COLORS[i] }} />
                ))}
              </span>
            </summary>
            <div className="prompt-rows">
              <div className="prompt-grid prompt-head">
                <span>Question</span><span>AI response</span><span>Your brand</span><span className="num">Brands</span><span className="num">Sources</span>
              </div>
              {t.prompts.flatMap((p) =>
                p.answers.map((a, i) => (
                  <div className="prompt-grid" key={a.id}>
                    <span className="prompt-text">{i === 0 ? p.text : ""}</span>
                    <div className="answer">
                      <span className="answer-source"><span className="dot" style={{ background: SOURCE_COLORS[a.provider] }} />{a.label} {a.flag}</span>
                      <p className="answer-snippet">{a.text.slice(0, 220)}{a.text.length > 220 ? "…" : ""}</p>
                      {a.text.length > 220 && (
                        <details className="answer-full">
                          <summary>View full response</summary>
                          <div>{a.text}</div>
                        </details>
                      )}
                    </div>
                    <span className="pills">
                      {a.mentioned ? <span className="pill pill-hit">Mentioned{a.position ? ` #${a.position}` : ""}</span> : <span className="pill pill-miss">Not mentioned</span>}
                      {a.cited && <span className="pill pill-shared">Cited</span>}
                    </span>
                    <span className="num">{a.brands}</span>
                    <span className="num">{a.sources}</span>
                  </div>
                )),
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
}

const FIRST_ROWS = 12;

function SimpleTable({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
  const [all, setAll] = useState(false);
  if (!rows.length) {
    return (
      <div className="inline-empty panel-body">
        <Icon name="globe" />
        <span>{empty}</span>
      </div>
    );
  }
  return (
    <div className="table-wrap panel-body">
      <table>
        <thead>
          <tr>{head.map((h, i) => <th key={h} className={i > 0 && i < 3 && typeof rows[0][i] === "number" ? "num" : ""}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {(all ? rows : rows.slice(0, FIRST_ROWS)).map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={typeof c === "number" ? "num" : ""} style={j === 0 ? { overflowWrap: "anywhere" } : undefined}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {rows.length > FIRST_ROWS && (
        <button type="button" className="show-more" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

// On a shared (read-only) page: the filters the report was shared with, as plain text.
function SharedFilters({ data, params, platforms }: { data: Data; params: Params; platforms: { value: string; label: string }[] }) {
  const c = data.countryOptions.find((x) => x.code === params.country);
  return (
    <p className="note shared-filters">
      {c ? `${c.flag} ${c.code}` : "🌐 Worldwide"} · {platforms.find((p) => p.value === params.platform)?.label ?? "All AI sources"} · Check of {data.run.label}
    </p>
  );
}
