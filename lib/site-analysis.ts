import { analyzeHtml, coreWebVitals, siteChecks, siteIssueCodes } from "./audit/crawl";
import { issueInfo } from "./audit/issues";
import { claudeJson, hasClaude } from "./claude";
import { COUNTRIES, COUNTRY_CODES, isCountry, labsCovers, type CountryCode } from "./countries";
import { dataForSeo, hasDataForSeo } from "./dataforseo";
import { cleanDomain } from "./domain";
import { appUrl, emailReady, escapeHtml, sendEmail } from "./email";
import { runPool } from "./http";
import { keywordMetrics, metricsSource, plannerKey } from "./keyword-planner";
import { isReady, providerByName, type ProviderName } from "./providers";
import { getText, listSitePages, pageSections } from "./site";
import { db } from "./supabase";

// Free website analysis: anyone enters a website and an email, and gets a DigitalRyze report
// (SEO score and issues, Google traffic and keywords, quick wins, competitor gaps, keywords to
// track, visibility in AI answers, and a short AI-written summary of the business) by email,
// with a link to the report page /analysis/<id>. Saved in site_analyses (migration 0042).
// Runs in the background (about 1–3 minutes); the page shows progress until it's ready.

export type Severity = "high" | "medium" | "low";
export type AnalysisIssue = { code: string; title: string; text: string; severity: Severity; fix: string };
export type QuickWin = { url: string; keyword: string; position: number; volume: number; tip: string };
export type Gap = { keyword: string; volume: number; competitor: string; position: number };
export type TrackKeyword = { keyword: string; volume: number; difficulty: number | null; position: number | null };
export type AnalysisData = {
  domain: string; country: CountryCode; createdAt: string;
  business: { name: string; type: string; about: string[]; customers: string; strengths: string } | null;
  score: number | null; pagesChecked: number; issues: AnalysisIssue[];
  mobile: { lcp: number | null; pass: boolean } | null;
  organic: { traffic: number; keywords: number; positions: { label: string; count: number }[] } | null;
  quickWins: QuickWin[]; gaps: Gap[]; competitors: string[]; keywords: TrackKeyword[];
  ai: { asked: number; platforms: string[]; share: number; mentions: number; answers: number; brands: { name: string; share: number; you: boolean }[]; questions: { q: string; mentioned: boolean }[] } | null;
  headline: string;
  volumeSource: "google_ads" | "dataforseo";
  problems: string[];
};
export type AnalysisRow = {
  id: string; domain: string; country: string | null; name: string | null; email: string | null; status: "running" | "ready" | "failed";
  step: string | null; data: AnalysisData | null; error: string | null; source: string; created_by: string | null;
  created_at: string; emailed_at: string | null; email_error: string | null;
};

export const SETUP = "Run supabase/migrations/0042_site_analyses.sql in the Supabase SQL editor to turn on the free website analysis.";
const table = () => db().from("site_analyses");
const setupError = (m: string) => (/site_analyses/.test(m) ? SETUP : m);

// ---- Starting, reading ----
export async function createAnalysis(input: { domain: string; name?: string | null; email?: string | null; country?: string | null; source: "test" | "website"; createdBy?: string | null }) {
  const domain = cleanDomain(input.domain);
  if (!domain) throw new Error("Enter a website, like example.com.");
  const email = (input.email ?? "").trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  const { data, error } = await table().insert({
    domain, email: email || null, name: (input.name ?? "").trim().slice(0, 120) || null,
    country: isCountry(input.country) ? input.country : null, status: "running", step: "Opening the website", source: input.source, created_by: input.createdBy ?? null,
  }).select("id").single();
  if (error) throw new Error(setupError(error.message));
  return data.id as string;
}

// A run still "running" after 10 minutes was stopped by the server (a run takes 1–3 minutes).
const STUCK = "It stopped before finishing. Try again.";
const unstick = <T extends { status: string; created_at: string; error: string | null }>(r: T): T =>
  r.status === "running" && Date.now() - new Date(r.created_at).getTime() > 10 * 60_000 ? { ...r, status: "failed", error: STUCK } : r;

export async function getAnalysis(id: string): Promise<AnalysisRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await table().select("*").eq("id", id).maybeSingle();
  return data ? unstick(data as AnalysisRow) : null;
}

export async function recentAnalyses(limit = 30) {
  const { data, error } = await table().select("id, domain, name, email, status, step, error, source, created_at, emailed_at, email_error, data->score").order("created_at", { ascending: false }).limit(limit);
  if (error) return { rows: [], setup: /site_analyses/.test(error.message) };
  return { rows: ((data ?? []) as unknown as (Omit<AnalysisRow, "data"> & { score: number | null })[]).map(unstick), setup: false };
}

const step = (id: string, text: string) => table().update({ step: text }).eq("id", id).then(() => undefined);

// ---- The run ----
export async function runAnalysis(id: string) {
  const row = await getAnalysis(id);
  if (!row || row.status !== "running") return;
  try {
    const data = await buildAnalysis(row);
    await table().update({ status: "ready", step: null, data }).eq("id", id);
    if (row.email) {
      const r = await emailReport({ ...row, data });
      await table().update(r.sent ? { emailed_at: new Date().toISOString(), email_error: null } : { email_error: r.error ?? "Not sent" }).eq("id", id);
    }
  } catch (e) {
    await table().update({ status: "failed", step: null, error: (e as Error).message.slice(0, 500) }).eq("id", id);
  }
}

export async function buildAnalysis(row: AnalysisRow): Promise<AnalysisData> {
  const domain = row.domain;
  const problems: string[] = [];
  const safe = <T,>(label: string, p: Promise<T>, fallback: T) => p.catch((e) => { problems.push(`${label}: ${(e as Error).message}`); return fallback; });

  // 1. The homepage (the business summary and the SEO check start from it).
  let home: { url: string; html: string; ms: number } | null = null;
  for (const url of [`https://${domain}/`, `https://www.${domain}/`, `http://${domain}/`]) {
    const t = Date.now();
    try {
      const r = await getText(url, 15_000);
      if (r.ok && /<html|<body|<head/i.test(r.text)) { home = { url: r.url || url, html: r.text, ms: Date.now() - t }; break; }
    } catch { /* try the next address */ }
  }
  if (!home) throw new Error(`We couldn't open ${domain}. Check the address and that the site is online.`);

  // 2. What the business is (and where), written by AI from the homepage.
  await step(row.id, "Reading the website");
  const summary = await safe("Business summary", summarise(domain, home.html), null);
  const country: CountryCode = isCountry(row.country) ? row.country : isCountry(summary?.country) ? summary.country : "US";

  // 3. Google data, the SEO check and the AI answers, side by side.
  await step(row.id, "Checking Google, the website and AI answers");
  const [seo, audit, ai] = await Promise.all([
    hasDataForSeo() ? safe("Google data", searchData(domain, country), null) : Promise.resolve(null),
    safe("SEO check", seoCheck(domain, home), null),
    summary?.questions?.length ? safe("AI answers", aiVisibility(domain, summary.name, summary.questions, country), null) : Promise.resolve(null),
  ]);
  if (!hasDataForSeo()) problems.push("Google data: DataForSEO isn't set up.");

  // 4. A short tip for each quick win, and the headline for the email.
  await step(row.id, "Writing the report");
  const quickWins = seo?.quickWins ?? [];
  const tips = await safe("Tips", writeTips(domain, summary?.name ?? domain, quickWins, audit?.issues ?? []), null);
  quickWins.forEach((q, i) => { q.tip = tips?.tips?.[i] ?? q.tip; });

  return {
    domain, country, createdAt: new Date().toISOString(),
    business: summary ? { name: summary.name, type: summary.type, about: summary.about, customers: summary.customers, strengths: summary.strengths } : null,
    score: audit?.score ?? null, pagesChecked: audit?.pages ?? 0, issues: audit?.issues ?? [], mobile: audit?.mobile ?? null,
    organic: seo?.organic ?? null, quickWins, gaps: seo?.gaps ?? [], competitors: seo?.competitors ?? [], keywords: seo?.keywords ?? [],
    ai,
    headline: tips?.headline || (quickWins[0] ? `${pathOf(quickWins[0].url)} is #${quickWins[0].position} for "${quickWins[0].keyword}" (${quickWins[0].volume.toLocaleString("en")} searches a month). Improving that page could move it to page 1.` : ""),
    volumeSource: seo?.volumeSource ?? "dataforseo",
    problems,
  };
}

const pathOf = (url: string) => { try { const u = new URL(url); return u.pathname === "/" ? "Home page" : u.pathname; } catch { return url; } };
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

// ---- Business summary (Claude) ----
type Summary = { name: string; type: string; country: string; about: string[]; customers: string; strengths: string; questions: string[] };
async function summarise(domain: string, html: string): Promise<Summary | null> {
  if (!hasClaude()) return null;
  const { title, sections } = pageSections(html);
  const meta = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i)?.[1] ?? "";
  const text = sections.map((s) => `${s.heading ? `## ${s.heading}\n` : ""}${s.text}`).join("\n").slice(0, 12_000);
  const { data } = await claudeJson<Summary>({
    system: "You write the 'About the business' part of a free website analysis. Use only what the homepage says; never invent facts, prices or numbers. Plain, short sentences.",
    input: `Website: ${domain}\nTitle: ${title}\nMeta description: ${meta}\n\nHomepage text:\n${text}`,
    effort: "low", maxTokens: 3000,
    schema: {
      type: "object", additionalProperties: false,
      required: ["name", "type", "country", "about", "customers", "strengths", "questions"],
      properties: {
        name: { type: "string", description: "The business or brand name" },
        type: { type: "string", description: "What kind of business, 2-5 words (e.g. Dental clinic)" },
        country: { type: "string", enum: [...COUNTRY_CODES, "OTHER"], description: "Country the business mainly serves" },
        about: { type: "array", items: { type: "string" }, description: "2-3 bullet points about what it offers (max 20 words each)" },
        customers: { type: "string", description: "Who its customers are, max 40 words" },
        strengths: { type: "string", description: "What it does well and one visible gap, max 40 words" },
        questions: { type: "array", items: { type: "string" }, description: "5 questions a potential customer would ask ChatGPT where a business like this could be recommended. Include the city or country when it is a local business. Never include the business name." },
      },
    },
  });
  return { ...data, about: data.about.slice(0, 3), questions: data.questions.slice(0, 5) };
}

// ---- Google data (DataForSEO Labs) ----
async function searchData(domain: string, country: CountryCode) {
  const loc = { location_code: COUNTRIES[country].locationCode, language_code: "en" };
  if (!labsCovers(loc.location_code)) throw new Error(`no Google traffic data for ${COUNTRIES[country].name}`);
  const result = (r: any) => r?.tasks?.[0]?.result?.[0] ?? null;
  const labs = (path: string, task: object) => dataForSeo(`dataforseo_labs/google/${path}/live`, [{ ...loc, ...task }], 60_000).then(result);
  const [overview, ranked, comps] = await Promise.all([
    labs("domain_rank_overview", { target: domain }),
    labs("ranked_keywords", { target: domain, limit: 300, item_types: ["organic"], order_by: ["ranked_serp_element.serp_item.etv,desc"] }),
    labs("competitors_domain", { target: domain, limit: 8, exclude_top_domains: true }).catch(() => null),
  ]);
  const org = overview?.items?.[0]?.metrics?.organic ?? {};
  const items: any[] = ranked?.items ?? [];
  const competitors = ((comps?.items ?? []) as any[]).map((c) => String(c.domain).replace(/^www\./, "")).filter((d) => d && d !== domain).slice(0, 3);

  // Competitor gaps: keywords the top two competitors rank for (top 20) and this site doesn't.
  const gapLists = await Promise.all(competitors.slice(0, 2).map((c) =>
    labs("domain_intersection", { target1: c, target2: domain, intersections: false, limit: 10, item_types: ["organic"], order_by: ["keyword_data.keyword_info.search_volume,desc"], filters: [["first_domain_serp_element.rank_group", "<=", 20]] })
      .then((r) => ((r?.items ?? []) as any[]).map((i) => ({ keyword: i.keyword_data?.keyword as string, volume: n(i.keyword_data?.keyword_info?.search_volume), competitor: c, position: n(i.first_domain_serp_element?.rank_group) })))
      .catch(() => [] as Gap[])));

  // Search volume: Google Keyword Planner when it's connected, otherwise DataForSEO's.
  const words = [...new Set([...items.slice(0, 150).map((i) => i.keyword_data?.keyword as string), ...gapLists.flat().map((g) => g.keyword)].filter(Boolean))];
  const planner = (await metricsSource()) ? await keywordMetrics(words, loc.location_code).catch(() => null) : null;
  const vol = (k: string, fallback: number) => { const m = planner?.get(plannerKey(k)); return m ? m.volume : fallback; };

  const rankedRows = items.map((i) => {
    const s = i.ranked_serp_element?.serp_item ?? {};
    const k = i.keyword_data?.keyword as string;
    return { keyword: k, position: n(s.rank_group), url: String(s.url ?? ""), volume: vol(k, n(i.keyword_data?.keyword_info?.search_volume)), difficulty: i.keyword_data?.keyword_properties?.keyword_difficulty ?? null };
  }).filter((r) => r.keyword && r.position > 0);

  // Quick wins: pages on positions 4-20 for keywords people search, biggest first; one per keyword.
  const seen = new Set<string>();
  const quickWins: QuickWin[] = rankedRows.filter((r) => r.position >= 4 && r.position <= 20 && r.volume >= 20 && r.url)
    .sort((a, b) => b.volume - a.volume)
    .filter((r) => (seen.has(r.keyword) ? false : (seen.add(r.keyword), true)))
    .slice(0, 15)
    .map((r) => ({ url: r.url, keyword: r.keyword, position: r.position, volume: r.volume, tip: "Improve this page's title, headings and content for this search." }));

  const gapSeen = new Set<string>();
  const gaps: Gap[] = gapLists.flat().map((g) => ({ ...g, volume: vol(g.keyword, g.volume) }))
    .sort((a, b) => b.volume - a.volume).filter((g) => g.keyword && (gapSeen.has(g.keyword) ? false : (gapSeen.add(g.keyword), true))).slice(0, 15);

  // Keywords to track: the most searched ones the site ranks for (top 50) and the biggest gaps.
  const trackSeen = new Set<string>();
  const keywords: TrackKeyword[] = [
    ...rankedRows.filter((r) => r.position <= 50).map((r) => ({ keyword: r.keyword, volume: r.volume, difficulty: r.difficulty, position: r.position })),
    ...gaps.map((g) => ({ keyword: g.keyword, volume: g.volume, difficulty: null, position: null })),
  ].sort((a, b) => b.volume - a.volume).filter((k) => (trackSeen.has(k.keyword) ? false : (trackSeen.add(k.keyword), true))).slice(0, 10);

  return {
    organic: {
      traffic: Math.round(n(org.etv)), keywords: n(org.count),
      positions: [
        { label: "Top 3", count: n(org.pos_1) + n(org.pos_2_3) },
        { label: "4–10", count: n(org.pos_4_10) },
        { label: "11–50", count: n(org.pos_11_20) + n(org.pos_21_30) + n(org.pos_31_40) + n(org.pos_41_50) },
        { label: "51–100", count: n(org.pos_51_60) + n(org.pos_61_70) + n(org.pos_71_80) + n(org.pos_81_90) + n(org.pos_91_100) },
      ],
    },
    quickWins, gaps, competitors, keywords,
    volumeSource: (planner ? "google_ads" : "dataforseo") as AnalysisData["volumeSource"],
  };
}

// ---- SEO check: the homepage and up to 9 more pages, plus site-wide checks ----
async function seoCheck(domain: string, home: { url: string; html: string; ms: number }) {
  const others = (await listSitePages(domain, 40).catch(() => [] as string[]))
    .filter((u) => u.replace(/\/$/, "") !== home.url.replace(/\/$/, "")).slice(0, 9);
  type P = ReturnType<typeof analyzeHtml> & { url: string; status: number; ms: number; size: number };
  const pages: P[] = [{ ...analyzeHtml(home.html, home.url, domain), url: home.url, status: 200, ms: home.ms, size: home.html.length }];
  const failed: { url: string; status: number }[] = [];
  await runPool(others, 5, async (url) => {
    const t = Date.now();
    try {
      const r = await getText(url, 12_000);
      if (!r.ok) { failed.push({ url, status: r.status }); return; }
      pages.push({ ...analyzeHtml(r.text, r.url || url, domain), url: r.url || url, status: r.status, ms: Date.now() - t, size: r.text.length });
    } catch { failed.push({ url, status: 0 }); }
  });
  const [checks, cwv] = await Promise.all([siteChecks(domain).catch(() => ({} as Record<string, unknown>)), coreWebVitals(home.url).catch(() => null)]);

  const titles = new Map<string, number>(), metas = new Map<string, number>();
  for (const p of pages) {
    const t = p.title.trim().toLowerCase(), m = p.meta_description.trim().toLowerCase();
    if (t) titles.set(t, (titles.get(t) ?? 0) + 1);
    if (m) metas.set(m, (metas.get(m) ?? 0) + 1);
  }
  const codesOf = (p: P) => {
    const c: string[] = [];
    if (!p.url.startsWith("https://")) c.push("not_https");
    const title = p.title.trim();
    if (!title) c.push("missing_title");
    else { if ((titles.get(title.toLowerCase()) ?? 0) > 1) c.push("duplicate_title"); if (title.length > 60) c.push("title_too_long"); if (title.length < 10) c.push("title_too_short"); }
    const meta = p.meta_description.trim();
    if (!meta) c.push("missing_meta"); else if ((metas.get(meta.toLowerCase()) ?? 0) > 1) c.push("duplicate_meta");
    if (p.h1_count === 0) c.push("missing_h1"); else if (p.h1_count > 1) c.push("multiple_h1");
    if (p.word_count < 50) c.push("js_only_content"); else if (p.word_count < 200) c.push("low_word_count");
    if (p.images_no_alt > 0) c.push("images_missing_alt");
    if (p.mixed_content > 0) c.push("mixed_content");
    if (p.ms > 1000) c.push("slow_page");
    if (p.size > 2_000_000) c.push("large_page");
    if (!p.has_viewport) c.push("no_viewport");
    if (p.schema_errors > 0) c.push("invalid_schema"); else if (!p.schema_types.length) c.push("no_schema");
    if (p.noindex) c.push("noindex");
    for (const f of p.flags) if (!c.includes(f)) c.push(f);
    return c;
  };
  const perPage = pages.map(codesOf);
  for (const f of failed) perPage.push([f.status === 0 ? "fetch_failed" : f.status >= 500 ? "http_5xx" : "http_4xx"]);
  const siteCodes = siteIssueCodes(checks as Record<string, any>);
  const sev = (code: string) => issueInfo(code)?.severity;

  // Score: the same formula as the Site audit.
  const pageScore = (codes: string[]) => Math.max(0, 1 - 0.35 * codes.filter((c) => sev(c) === "error").length - 0.08 * codes.filter((c) => sev(c) === "warning").length);
  const raw = (perPage.reduce((s, c) => s + pageScore(c), 0) / perPage.length) * 100
    - 5 * siteCodes.filter((c) => sev(c) === "error").length - 2 * siteCodes.filter((c) => sev(c) === "warning").length
    - (cwv && !cwv.pass ? 5 : 0);
  const score = Math.max(0, Math.min(100, Math.round(raw)));

  // Issues: one line per kind of problem, worst first.
  const count = new Map<string, number>();
  for (const codes of perPage) for (const c of new Set(codes)) count.set(c, (count.get(c) ?? 0) + 1);
  const level = (s: string | undefined): Severity => (s === "error" ? "high" : s === "warning" ? "medium" : "low");
  const issues: AnalysisIssue[] = [
    ...siteCodes.map((code) => ({ code, n: 0 })), ...[...count].map(([code, k]) => ({ code, n: k })),
  ].flatMap(({ code, n: k }) => {
    const info = issueInfo(code);
    if (!info) return [];
    const unit = info.unit ?? "pages";
    const text = k ? `${k} of ${perPage.length} ${unit} checked ${k === 1 ? fixVerb(info.label) : info.label}.` : `${info.label}.`;
    return [{ code, title: info.title, text: text.charAt(0).toUpperCase() + text.slice(1), severity: level(info.severity), fix: info.fix }];
  });
  if (cwv && !cwv.pass) issues.push({ code: "slow_mobile", title: "Slow on mobile", text: `The home page takes ${cwv.lcp ? (cwv.lcp / 1000).toFixed(1) : "over 2.5"}s to show its main content on mobile (Google's target is 2.5s).`, severity: "high", fix: "Compress images, remove unused scripts and use caching or a CDN." });
  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  issues.sort((a, b) => order[a.severity] - order[b.severity]);
  return { score, pages: perPage.length, issues, mobile: cwv ? { lcp: cwv.lcp ?? null, pass: cwv.pass } : null };
}
// "don't have a title tag" → "doesn't have a title tag", for one page.
const fixVerb = (label: string) => label.replace(/^don't /, "doesn't ").replace(/^have /, "has ").replace(/^are /, "is ").replace(/^load /, "loads ").replace(/^return /, "returns ").replace(/^show /, "shows ").replace(/^need /, "needs ").replace(/^link /, "links ").replace(/^contain /, "contains ").replace(/^aren't /, "isn't ");

// ---- Visibility in AI answers ----
const AI_PLATFORMS: ProviderName[] = ["openai", "gemini", "ai_overview"];
async function aiVisibility(domain: string, name: string, questions: string[], country: CountryCode) {
  const platforms = AI_PLATFORMS.map((p) => providerByName[p]).filter((p) => p && isReady(p));
  if (!platforms.length) throw new Error("no AI platform keys are set");
  const jobs = questions.flatMap((q, qi) => platforms.map((p) => ({ q, qi, p })));
  const answers: { qi: number; platform: string; text: string }[] = [];
  await runPool(jobs, 6, async ({ q, qi, p }) => {
    try {
      const raw = await p.call(q, country);
      const { text, citations } = p.extract(raw);
      if (text) answers.push({ qi, platform: p.label, text: `${text}\n${citations.map((c) => c.url).join("\n")}` });
    } catch { /* one failed answer is left out */ }
  });
  if (!answers.length) throw new Error("no AI platform answered");

  // Which businesses each answer names (Claude), and whether this one is among them.
  const root = domain.split(".")[0].toLowerCase();
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const nameKey = key(name);
  const isYou = (s: string) => { const l = s.toLowerCase(); return l.includes(domain) || l.includes(`${root}.`) || (nameKey.length >= 4 && key(s).includes(nameKey)); };
  let named: string[][] = answers.map(() => []);
  if (hasClaude()) {
    const { data } = await claudeJson<{ answers: { index: number; businesses: string[] }[] }>({
      system: "List the businesses, brands or companies that each AI answer recommends or names as an option. Use each business's usual short name. Skip directories, review sites and marketplaces (Google, Yelp, Trustpilot, Wikipedia).",
      input: answers.map((a, i) => `### Answer ${i}\n${a.text.slice(0, 3000)}`).join("\n\n"),
      effort: "low", maxTokens: 6000,
      schema: { type: "object", additionalProperties: false, required: ["answers"], properties: { answers: { type: "array", items: { type: "object", additionalProperties: false, required: ["index", "businesses"], properties: { index: { type: "integer" }, businesses: { type: "array", items: { type: "string" } } } } } } },
    }).catch(() => ({ data: { answers: [] } }));
    for (const a of data.answers) if (named[a.index]) named[a.index] = a.businesses.slice(0, 15);
  }
  const mentionedIn = answers.map((a, i) => isYou(a.text) || named[i].some(isYou));
  const tally = new Map<string, { name: string; k: number }>();
  for (const list of named) {
    for (const k of new Set(list.filter((x) => !isYou(x)).map(key).filter(Boolean))) {
      const e = tally.get(k) ?? { name: list.find((x) => key(x) === k)!.trim(), k: 0 };
      e.k++; tally.set(k, e);
    }
  }
  const pct = (k: number) => Math.round((k / answers.length) * 100);
  const mentions = mentionedIn.filter(Boolean).length;
  const brands = [...tally.values()].sort((a, b) => b.k - a.k).slice(0, 5).map((b) => ({ name: b.name, share: pct(b.k), you: false }));
  brands.push({ name: `${name} (you)`, share: pct(mentions), you: true });
  brands.sort((a, b) => b.share - a.share);
  return {
    asked: questions.length, platforms: platforms.map((p) => p.label), share: pct(mentions), mentions, answers: answers.length, brands,
    questions: questions.map((q, qi) => ({ q, mentioned: answers.some((a, i) => a.qi === qi && mentionedIn[i]) })),
  };
}

// ---- Tips for the quick wins, and the email's headline (Claude) ----
async function writeTips(domain: string, name: string, wins: QuickWin[], issues: AnalysisIssue[]) {
  if (!hasClaude() || (!wins.length && !issues.length)) return null;
  const { data } = await claudeJson<{ tips: string[]; headline: string }>({
    system: "You write short, practical SEO advice for a small business owner. Plain words, no jargon, no promises. Never invent numbers beyond those given.",
    input: `Business: ${name} (${domain})\n\nQuick wins (page, keyword, current Google position, monthly searches):\n${wins.map((w, i) => `${i}. ${pathOf(w.url)} | "${w.keyword}" | #${w.position} | ${w.volume}`).join("\n") || "none"}\n\nTop SEO issues:\n${issues.slice(0, 5).map((x) => `- ${x.text}`).join("\n") || "none"}`,
    effort: "low", maxTokens: 3000,
    schema: { type: "object", additionalProperties: false, required: ["tips", "headline"], properties: {
      tips: { type: "array", items: { type: "string" }, description: "One tip per quick win, in the same order: what to change on that page to rank higher for that keyword, max 18 words" },
      headline: { type: "string", description: "The single biggest quick win, in one or two sentences, with its page, keyword and searches a month (or the most important issue if there are no quick wins)" },
    } },
  });
  return data;
}

// ---- The email ----
export async function emailReport(row: Pick<AnalysisRow, "id" | "domain" | "name" | "email"> & { data: AnalysisData }) {
  if (!row.email) return { sent: false, error: "No email address." };
  if (!emailReady()) return { sent: false, error: "Email isn't set up yet." };
  const d = row.data;
  const link = `${appUrl()}/analysis/${row.id}`;
  const first = (row.name ?? "").trim().split(/\s+/)[0] || "there";
  const tiles: [string, string][] = [
    ["SEO health score", d.score != null ? `${d.score} / 100` : "–"],
    ["Keywords ranking", d.organic ? d.organic.keywords.toLocaleString("en") : "–"],
    ["SEO issues found", String(d.issues.filter((i) => i.severity !== "low").length)],
    ["AI visibility", d.ai ? `${d.ai.share}%` : "–"],
  ];
  const cell = ([k, v]: [string, string]) => `<td width="50%" style="padding:6px"><div style="border:1px solid #E1E6EE;border-radius:10px;padding:14px"><div style="font-size:12px;color:#4A5668;font-weight:600">${k}</div><div style="font-size:26px;font-weight:700;color:#0E1B2C">${escapeHtml(v)}</div></div></td>`;
  const html = `<!doctype html><html><body style="margin:0;background:#F4F6FA;font-family:Arial,Helvetica,sans-serif;color:#0E1B2C">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6FA;padding:24px 12px"><tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:12px;overflow:hidden">
<tr><td style="background:#0E1B2C;padding:20px 28px;font-size:20px;font-weight:700;color:#FFFFFF">Digital<span style="color:#F26B1D">RYZE</span></td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 14px;font-size:24px">Hi ${escapeHtml(first)}, your report is ready</h1>
<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#2B3647">We analysed ${escapeHtml(row.domain)} on Google and in AI answers. Here are the headlines:</p>
<table width="100%" cellpadding="0" cellspacing="0"><tr>${cell(tiles[0])}${cell(tiles[1])}</tr><tr>${cell(tiles[2])}${cell(tiles[3])}</tr></table>
${d.headline ? `<div style="background:#F1F5FF;border-radius:10px;padding:14px 16px;margin:16px 0;font-size:14px;line-height:1.55;color:#2B3647"><strong>Biggest quick win:</strong> ${escapeHtml(d.headline)}</div>` : ""}
<p style="margin:20px 0;text-align:center"><a href="${link}" style="display:inline-block;background:#F26B1D;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:16px;padding:14px 32px;border-radius:10px">View your full report</a></p>
<p style="margin:0;padding-top:16px;border-top:1px solid #EEF1F5;font-size:14px;line-height:1.6;color:#2B3647">Want help acting on it? Reply to this email to book a free 30-minute call, and we'll walk you through a 90-day plan.</p>
</td></tr></table>
<p style="font-size:12px;color:#4A5668;line-height:1.5">You asked for this report on digitalryze.com. DigitalRyze · Ahmedabad · London</p>
</td></tr></table></body></html>`;
  const text = `Hi ${first}, your website analysis for ${row.domain} is ready.\n\n${tiles.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${d.headline ? `Biggest quick win: ${d.headline}\n\n` : ""}View your full report: ${link}\n\nReply to this email to book a free 30-minute call.\n\nDigitalRyze`;
  return sendEmail({ to: row.email, subject: `Your website analysis for ${row.domain} is ready`, html, text, fromName: "DigitalRyze", replyTo: process.env.ANALYSIS_REPLY_TO || null });
}
