import { AI_BOTS, analyzeHtml, coreWebVitals, ruleMatches, SEARCH_BOTS, siteChecks, siteIssueCodes } from "./audit/crawl";
import { issueInfo } from "./audit/issues";
import { claudeJson, hasClaude } from "./claude";
import { COUNTRIES, COUNTRY_CODES, isCountry, labsCovers, type CountryCode } from "./countries";
import { dataForSeo, hasDataForSeo } from "./dataforseo";
import { getDomainReport } from "./domain-overview";
import { hasKeywordCom } from "./keywordcom";
import { loadRankReport } from "./rank-report";
import { cleanDomain } from "./domain";
import { runPool } from "./http";
import { keywordMetrics, metricsSource, plannerKey } from "./keyword-planner";
import { isReady, providerByName, type ProviderName } from "./providers";
import { coreKey, finalCheck, groupVariants, livePositions } from "./site-analysis-checks";
import { getText, listSitePages, pageSections } from "./site";
import { db } from "./supabase";

// Free website analysis, the engine only: digitalryze.com's "Free website analysis" (its own Vercel
// project) sends a website here through /api/analysis, and gets back the report's data (SEO score
// and issues, Google traffic and keywords, quick wins, competitor gaps, keywords to track,
// visibility in AI answers, and a short AI-written summary of the business). The website shows the
// report and sends the email; RyzeIQ has no screen for it. Saved in site_analyses (migration 0042).
// A run takes about 1–3 minutes, in the background; when it ends, the website's callback is called.

export type Severity = "high" | "medium" | "low";
export type AnalysisIssue = { code: string; title: string; text: string; severity: Severity; fix: string };
export type QuickWin = { url: string; keyword: string; position: number; volume: number; tip: string; variants?: string[] };
export type Gap = { keyword: string; volume: number; competitor: string; position: number; variants?: string[] };
export type TrackKeyword = { keyword: string; volume: number; difficulty: number | null; position: number | null; variants?: string[]; live?: boolean }; // live: position checked today (null = below #20)
// Raised whenever the report gains sections, so older saved reports aren't reused for new requests.
export const REPORT_VERSION = 5;
export type RankingRow = { keyword: string; position: number | null; volume: number | null; url: string | null; change: number | null; variants?: string[] };
export type Rankings = { source: "tracking" | "google" | "saved"; rows: RankingRow[]; checked?: string | null; live?: boolean };
export type AnalysisData = {
  version?: number;
  domain: string; country: CountryCode; createdAt: string;
  business: { name: string; type: string; about: string[]; customers: string; strengths: string } | null;
  score: number | null; pagesChecked: number; issues: AnalysisIssue[];
  // Added Dec 2026 (older reports don't have them):
  aiHealth?: number | null; // can AI read and understand the pages (0-100, as in the Site audit)
  counts?: { errors: number; warnings: number; notices: number };
  pageStats?: { healthy: number; issues: number; broken: number; redirected: number; blocked: number };
  bots?: { name: string; label: string; blocked: boolean }[]; // robots.txt rules for AI and search crawlers
  llmsTxt?: boolean | null;
  // Keyword rankings from the portal: Position tracking first, then Google data, then a saved Domain overview.
  rankings?: Rankings | null;
  mobile: { lcp: number | null; pass: boolean; cls?: number | null; inp?: number | null; tbt?: number | null } | null;
  // When and where positions were re-checked on Google (quick wins and Google rankings).
  checked?: { date: string; where: string } | null;
  checks?: string[]; // what the final check corrected (for us, not shown)
  organic: { traffic: number; keywords: number; positions: { label: string; count: number }[] } | null;
  quickWins: QuickWin[]; gaps: Gap[]; competitors: string[]; keywords: TrackKeyword[];
  ai: { asked: number; platforms: string[]; share: number; mentions: number; answers: number; brands: { name: string; share: number; you: boolean }[]; questions: { q: string; mentioned: boolean }[] } | null;
  headline: string;
  volumeSource: "google_ads" | "dataforseo";
  problems: string[];
};
export type AnalysisRow = {
  id: string; domain: string; country: string | null; name: string | null; email: string | null; status: "running" | "ready" | "failed";
  step: string | null; data: AnalysisData | null; error: string | null; source: string; copied_from: string | null; created_at: string;
  phone?: string | null; budget?: string | null;
};

export const SETUP = "Run supabase/migrations/0042_site_analyses.sql in the Supabase SQL editor to turn on the free website analysis.";
const table = () => db().from("site_analyses");
const setupError = (m: string) => (/site_analyses/.test(m) ? SETUP : m);

// The website's requests carry ANALYSIS_API_KEY (the same long password in both Vercel projects).
export function authorised(req: Request) {
  const key = process.env.ANALYSIS_API_KEY;
  return !!key && key.length >= 24 && req.headers.get("authorization") === `Bearer ${key}`;
}

// ---- Starting, reading ----
export async function createAnalysis(input: { domain: string; name?: string | null; email?: string | null; phone?: string | null; budget?: string | null; country?: string | null; source: "website" }) {
  const domain = cleanDomain(input.domain);
  if (!domain) throw new Error("Enter a website, like example.com.");
  const email = (input.email ?? "").trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  // Each website is analysed at most once a day: a newer request gets a copy of that report
  // (only a report with every current section).
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { data: latest, error: readError } = await table().select("id, data").eq("domain", domain).eq("status", "ready").gte("created_at", since).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (readError) throw new Error(setupError(readError.message));
  const recent = latest && (latest.data as AnalysisData | null)?.version === REPORT_VERSION ? latest : null;
  // A limit on new analyses a day keeps costs under control (ANALYSIS_DAILY_LIMIT, default 50).
  if (!recent) {
    const { count } = await table().select("id", { count: "exact", head: true }).gte("created_at", since).is("copied_from", null);
    if ((count ?? 0) >= (Number(process.env.ANALYSIS_DAILY_LIMIT) || 50)) throw new Error("Too many analyses today. Try again tomorrow.");
  }
  const contact = { phone: (input.phone ?? "").replace(/[^\d+ ()-]/g, "").trim().slice(0, 30) || null, budget: (input.budget ?? "").trim().slice(0, 60) || null };
  const insert = (extra: object) => table().insert({
    ...extra,
    domain, email: email || null, name: (input.name ?? "").trim().slice(0, 120) || null,
    country: isCountry(input.country) ? input.country : null, status: "running", step: "Opening the website", source: input.source,
    ...(recent ? { status: "ready", step: null, data: recent.data, copied_from: recent.id } : {}),
  }).select("id, status").single();
  let { data, error } = await insert(contact);
  // Before migration 0043 (phone, budget): save without them.
  if (error && /phone|budget/.test(error.message)) ({ data, error } = await insert({}));
  if (error || !data) throw new Error(setupError(error?.message ?? "Couldn't save."));
  return { id: data.id as string, ready: data.status === "ready" };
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

const step = (id: string, text: string) => table().update({ step: text }).eq("id", id).then(() => undefined);

// ---- The run ----
// The website is told 10 minutes after the request (it then emails the report): /api/analysis/due,
// called every minute by a timer in Supabase (migration 0045), sends what's due. Before that
// migration is run, it's told as soon as the report is ready.
export const EMAIL_AFTER_MS = 10 * 60_000;
export async function runAnalysis(id: string, callback?: string | null) {
  const okCallback = callback && (/^https:\/\//i.test(callback) || /^http:\/\/localhost[:/]/i.test(callback)) ? callback : null;
  let timed = false;
  if (okCallback) timed = !(await table().update({ callback: okCallback }).eq("id", id)).error;
  const row = await getAnalysis(id);
  if (row?.status === "running") {
    try {
      const data = await buildAnalysis(row);
      await table().update({ status: "ready", step: null, data }).eq("id", id);
    } catch (e) {
      await table().update({ status: "failed", step: null, error: (e as Error).message.slice(0, 500) }).eq("id", id);
    }
  }
  if (okCallback && !timed) await notify(id, okCallback);
}

// Tells the website the report is finished (it then emails it). Only https addresses.
export async function notify(id: string, callback: string): Promise<boolean> {
  if (!/^https:\/\//i.test(callback) && !/^http:\/\/localhost[:/]/i.test(callback)) return false;
  const res = await fetch(callback, {
    method: "POST", signal: AbortSignal.timeout(30_000),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.ANALYSIS_API_KEY ?? ""}` },
    body: JSON.stringify({ id }),
  }).catch(() => null);
  return !!res?.ok;
}

// Reports whose email is due (ready, asked for 10+ minutes ago, not sent yet): tell their website.
// Each one is claimed first, so two timers running at once never send it twice; a failed send is
// tried again next minute, up to 5 times.
export async function sendDueEmails(): Promise<{ sent: number; failed: number }> {
  const now = Date.now();
  const { data, error } = await table().select("id, callback, email_tries").eq("status", "ready").is("emailed_at", null).not("callback", "is", null)
    .lte("created_at", new Date(now - EMAIL_AFTER_MS).toISOString()).gte("created_at", new Date(now - 2 * 86_400_000).toISOString()).lt("email_tries", 5).limit(20);
  if (error) throw new Error(error.message);
  let sent = 0, failed = 0;
  await Promise.all((data ?? []).map(async (r: { id: string; callback: string; email_tries: number }) => {
    const { data: claimed } = await table().update({ emailed_at: new Date().toISOString(), email_tries: r.email_tries + 1 }).eq("id", r.id).is("emailed_at", null).select("id");
    if (!claimed?.length) return;
    if (await notify(r.id, r.callback)) sent++;
    else { failed++; await table().update({ emailed_at: null }).eq("id", r.id); }
  }));
  return { sent, failed };
}

export async function buildAnalysis(row: AnalysisRow): Promise<AnalysisData> {
  const domain = row.domain;
  const problems: string[] = [];
  const safe = <T,>(label: string, p: Promise<T>, fallback: T) => p.catch((e) => { problems.push(`${label}: ${(e as Error).message}`); return fallback; });

  // 1. The homepage (the business summary and the SEO check start from it).
  let home: { url: string; html: string; ms: number } | null = null;
  // Slow sites (a cold cache) get a second try at the main address.
  for (const url of [`https://${domain}/`, `https://${domain}/`, `https://www.${domain}/`, `http://${domain}/`]) {
    const t = Date.now();
    try {
      const r = await getText(url, 25_000);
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
    hasDataForSeo() ? safe("Google data", searchData(domain, country, summary), null) : Promise.resolve(null),
    safe("SEO check", seoCheck(domain, home), null),
    summary?.questions?.length ? safe("AI answers", aiVisibility(domain, summary.name, summary.questions, country), null) : Promise.resolve(null),
  ]);
  if (!hasDataForSeo()) problems.push("Google data: DataForSEO isn't set up.");

  const rankings = await safe("Keyword rankings", keywordRankings(domain, country, seo?.ranked ?? []), null);

  // 4. Today's Google positions for what the client sees first: DataForSEO's ranking database
  // can be weeks old. 10–15 checks (about 5–8 US cents).
  let quickWins = groupVariants(seo?.quickWins ?? []);
  let checked: AnalysisData["checked"] = null;
  if (hasDataForSeo() && labsCovers(COUNTRIES[country].locationCode)) {
    const loc = COUNTRIES[country].locationCode;
    const rankRows = rankings?.source === "google" ? groupVariants(rankings.rows) : [];
    const live = new Map<string, { position: number | null; url: string | null }>();
    const check = async (kws: string[]) => { const todo = kws.filter((k) => !live.has(k)); if (todo.length) for (const [k, v] of await livePositions(domain, todo, loc).catch(() => new Map())) live.set(k, v); };
    await check([...new Set([...quickWins.slice(0, 5).map((q) => q.keyword), ...rankRows.slice(0, 5).map((r) => r.keyword)])]);
    // Quick wins: keep checking (5 at a time, at most 15 checks in all) until 5 are confirmed on page 1–2.
    const confirmed = () => quickWins.filter((q) => { const l = live.get(q.keyword); return l?.position != null && l.position >= 4 && l.position <= 20; });
    for (let i = 5; confirmed().length < 5 && i < quickWins.length && live.size < 15; i += 5) await check(quickWins.slice(i, i + 5).map((q) => q.keyword));
    if (live.size) {
      checked = { date: new Date().toISOString().slice(0, 10), where: `Google ${COUNTRIES[country].name} · desktop` };
      // Only positions confirmed today are shown.
      quickWins = confirmed().map((q) => { const l = live.get(q.keyword)!; return { ...q, position: l.position!, url: l.url ?? q.url }; });
      if (seo) seo.keywords = seo.keywords.map((k) => { const l = live.get(k.keyword); return l ? { ...k, position: l.position, live: true } : k; });
      if (rankings?.source === "google") {
        rankings.rows = rankRows.filter((r) => live.has(r.keyword)).map((r) => { const l = live.get(r.keyword)!; return { ...r, position: l.position, url: l.url ?? r.url }; })
          .sort((a, b) => (a.position ?? 999) - (b.position ?? 999));
        rankings.checked = checked.date; rankings.live = true;
      }
    }
  }

  // 5. A short tip for each quick win, and the headline for the email.
  await step(row.id, "Writing the report");
  const tips = await safe("Tips", writeTips(domain, summary?.name ?? domain, quickWins, audit?.issues ?? []), null);
  quickWins.forEach((q, i) => { q.tip = tips?.tips?.[i] ?? q.tip; });

  return finalCheck({
    version: REPORT_VERSION, domain, country, createdAt: new Date().toISOString(), checked,
    business: summary ? { name: summary.name, type: summary.type, about: summary.about, customers: summary.customers, strengths: summary.strengths } : null,
    score: audit?.score ?? null, pagesChecked: audit?.pages ?? 0, issues: audit?.issues ?? [], mobile: audit?.mobile ?? null,
    aiHealth: audit?.aiHealth ?? null, counts: audit?.counts, pageStats: audit?.pageStats, bots: audit?.bots, llmsTxt: audit?.llmsTxt ?? null, rankings,
    organic: seo?.organic ?? null, quickWins, gaps: seo?.gaps ?? [], competitors: seo?.competitors ?? [], keywords: seo?.keywords ?? [],
    ai,
    headline: tips?.headline || (quickWins[0] ? `${pathOf(quickWins[0].url)} is #${quickWins[0].position} for "${quickWins[0].keyword}" (${quickWins[0].volume.toLocaleString("en")} searches a month). Improving that page could move it to page 1.` : ""),
    volumeSource: seo?.volumeSource ?? "dataforseo",
    problems,
  });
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
// Keyword rankings, from what the portal already has: Position tracking (Keyword.com) for domains
// we track, then this run's Google data (DataForSEO), then a saved Domain overview report.
async function keywordRankings(domain: string, country: CountryCode, ranked: { keyword: string; position: number; volume: number; url: string | null }[]): Promise<Rankings | null> {
  const top = (rows: RankingRow[]) => {
    const seen = new Set<string>();
    // Best position first, so a keyword tracked in several places keeps its best one.
    return [...rows].sort((a, b) => (a.position ?? 999) - (b.position ?? 999) || (b.volume ?? 0) - (a.volume ?? 0))
      .filter((r) => r.keyword && (seen.has(r.keyword.toLowerCase()) ? false : (seen.add(r.keyword.toLowerCase()), true))).slice(0, 10);
  };
  if (hasKeywordCom()) {
    const report = await loadRankReport(domain).catch(() => null);
    const rows = report?.rows ?? [];
    if (rows.length) return { source: "tracking", rows: top(rows.map((r) => ({ keyword: r.keyword, position: r.rank, volume: r.volume, url: r.url, change: r.change.month }))) };
  }
  if (ranked.length) {
    const rows = [...ranked].sort((a, b) => b.volume - a.volume).slice(0, 40);
    return { source: "google", rows: top(rows.map((r) => ({ keyword: r.keyword, position: r.position, volume: r.volume, url: r.url, change: null }))) };
  }
  const saved = (await getDomainReport(domain, country).catch(() => null))?.report;
  if (saved?.topKeywords?.length) return { source: "saved", rows: top(saved.topKeywords.slice(0, 40).map((k) => ({ keyword: k.keyword, position: k.position || null, volume: k.volume, url: k.url || null, change: null }))) };
  return null;
}

// Sites that share keywords with everyone (SEO tools, directories, marketplaces, social and
// reference sites): never real competitors, and their keywords make nonsense "gaps".
const NOT_COMPETITORS = /(^|\.)(semrush|ahrefs|moz|similarweb|ubersuggest|neilpatel|spyfu|serpstat|seranking|hubspot|wordpress|wix|squarespace|shopify|godaddy|clutch|designrush|goodfirms|upcity|themanifest|digitalagencynetwork|agencyspotter|topseos|topdigitalagency|bark|agencyvista|sortfolio|selectedfirms|techbehemoths|superbcompanies|toptal|g2|capterra|trustpilot|yelp|bbb|yellowpages|thumbtack|angi|houzz|expertise|sortlist|fiverr|upwork|indeed|glassdoor|linkedin|facebook|instagram|twitter|x|tiktok|pinterest|youtube|reddit|quora|medium|wikipedia|wikihow|forbes|investopedia|amazon|ebay|etsy|walmart|apple|google|microsoft|bing|yahoo|nytimes|bbc|cnn|gov|edu)\.[a-z.]+$/i;

// Keeps only the keywords that fit what the business sells (Claude reads the business summary).
// Without Claude, or if it fails, keeps them all.
async function relevantKeywords(summary: Summary | null, domain: string, words: string[]): Promise<Set<string> | null> {
  if (!hasClaude() || !summary || !words.length) return null;
  const { data } = await claudeJson<{ keep: number[] }>({
    system: "You pick the Google searches a business's potential customers would make to find what it sells. Leave out searches for other brands, apps, websites, tools, people, celebrities, news, jobs, and anything unrelated to the business's services or products.",
    input: `Business: ${summary.name} (${domain}), ${summary.type}\nWhat it does:\n${summary.about.map((a) => `- ${a}`).join("\n")}\nCustomers: ${summary.customers}\n\nSearches:\n${words.map((w, i) => `${i}. ${w}`).join("\n")}`,
    effort: "low", maxTokens: 4000,
    schema: { type: "object", additionalProperties: false, required: ["keep"], properties: { keep: { type: "array", items: { type: "integer" }, description: "Numbers of the searches that fit this business" } } },
  });
  return new Set((data.keep ?? []).map((i) => words[i]).filter(Boolean));
}

async function searchData(domain: string, country: CountryCode, summary: Summary | null) {
  const loc = { location_code: COUNTRIES[country].locationCode, language_code: "en" };
  if (!labsCovers(loc.location_code)) throw new Error(`no Google traffic data for ${COUNTRIES[country].name}`);
  const result = (r: any) => r?.tasks?.[0]?.result?.[0] ?? null;
  const labs = (path: string, task: object) => dataForSeo(`dataforseo_labs/google/${path}/live`, [{ ...loc, ...task }], 60_000).then(result);
  const [overview, ranked, comps] = await Promise.all([
    labs("domain_rank_overview", { target: domain }),
    labs("ranked_keywords", { target: domain, limit: 300, item_types: ["organic"], order_by: ["ranked_serp_element.serp_item.etv,desc"] }),
    labs("competitors_domain", { target: domain, limit: 25, exclude_top_domains: true }).catch(() => null),
  ]);
  const org = overview?.items?.[0]?.metrics?.organic ?? {};
  const items: any[] = ranked?.items ?? [];
  // Real competitors only: no SEO tools, directories or giant sites (more than 15 times this site's
  // Google keywords means a site that ranks for everything, like semrush.com).
  const ownCount = n(org.count);
  const competitors = ((comps?.items ?? []) as any[])
    .filter((c) => !ownCount || !n(c.full_domain_metrics?.organic?.count) || n(c.full_domain_metrics.organic.count) <= ownCount * 15)
    .map((c) => String(c.domain).replace(/^www\./, "")).filter((d) => d && d !== domain && !NOT_COMPETITORS.test(d)).slice(0, 3);

  // Competitor gaps: keywords the top two competitors rank for (top 20) and this site doesn't.
  const gapLists = await Promise.all(competitors.map((c) =>
    labs("domain_intersection", { target1: c, target2: domain, intersections: false, limit: 30, item_types: ["organic"], order_by: ["keyword_data.keyword_info.search_volume,desc"], filters: [["first_domain_serp_element.rank_group", "<=", 10]] })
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

  // Only keywords that fit the business, for quick wins, gaps and keywords to track.
  const candidates = [...new Set([...rankedRows.filter((r) => r.position <= 50).map((r) => r.keyword), ...gapLists.flat().map((g) => g.keyword)].filter(Boolean))];
  const fits = await relevantKeywords(summary, domain, candidates).catch(() => null);
  const ok = (k: string) => !fits || fits.has(k);

  // Quick wins: pages on positions 4-20 for keywords people search, biggest first; one per keyword.
  const seen = new Set<string>();
  const quickWins: QuickWin[] = rankedRows.filter((r) => r.position >= 4 && r.position <= 20 && r.volume >= 20 && r.url && ok(r.keyword))
    .sort((a, b) => b.volume - a.volume)
    .filter((r) => (seen.has(r.keyword) ? false : (seen.add(r.keyword), true)))
    .slice(0, 15)
    .map((r) => ({ url: r.url, keyword: r.keyword, position: r.position, volume: r.volume, tip: "Improve this page's title, headings and content for this search." }));

  // A gap is a search the site doesn't show up for at all (not even in other words).
  const ownCores = new Set(rankedRows.map((r) => coreKey(r.keyword)));
  const gapSeen = new Set<string>();
  const gaps: Gap[] = gapLists.flat().filter((g) => g.keyword && ok(g.keyword) && !ownCores.has(coreKey(g.keyword))).map((g) => ({ ...g, volume: vol(g.keyword, g.volume) }))
    .filter((g) => g.volume >= 50)
    .sort((a, b) => b.volume - a.volume).filter((g) => g.keyword && (gapSeen.has(g.keyword) ? false : (gapSeen.add(g.keyword), true)))
    // At most 5 from one competitor, so one site can't fill the list.
    .filter(((per: Map<string, number>) => (g: Gap) => { const k = (per.get(g.competitor) ?? 0) + 1; per.set(g.competitor, k); return k <= 5; })(new Map())).slice(0, 15);

  // Keywords to track: the most searched ones the site ranks for (top 50) and the biggest gaps.
  const trackSeen = new Set<string>();
  const keywords: TrackKeyword[] = [
    ...rankedRows.filter((r) => r.position <= 50 && ok(r.keyword)).map((r) => ({ keyword: r.keyword, volume: r.volume, difficulty: r.difficulty, position: r.position })),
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
    ranked: rankedRows.map((r) => ({ keyword: r.keyword, position: r.position, volume: r.volume, url: r.url || null })),
    volumeSource: (planner ? "google_ads" : "dataforseo") as AnalysisData["volumeSource"],
  };
}

// ---- SEO check: the homepage and up to 24 more pages, plus site-wide checks ----
async function seoCheck(domain: string, home: { url: string; html: string; ms: number }) {
  const others = (await listSitePages(domain, 80).catch(() => [] as string[]))
    .filter((u) => u.replace(/\/$/, "") !== home.url.replace(/\/$/, "")).slice(0, 24);
  type P = ReturnType<typeof analyzeHtml> & { url: string; status: number; ms: number; size: number; redirected: boolean };
  const pages: P[] = [{ ...analyzeHtml(home.html, home.url, domain), url: home.url, status: 200, ms: home.ms, size: home.html.length, redirected: false }];
  const failed: { url: string; status: number }[] = [];
  await runPool(others, 5, async (url) => {
    const t = Date.now();
    try {
      const r = await getText(url, 12_000);
      if (!r.ok) { failed.push({ url, status: r.status }); return; }
      const end = r.url || url;
      pages.push({ ...analyzeHtml(r.text, end, domain), url: end, status: r.status, ms: Date.now() - t, size: r.text.length, redirected: end.replace(/\/$/, "") !== url.replace(/\/$/, "") });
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
    if (p.text_ratio < 0.1 && p.word_count >= 50) c.push("low_text_ratio");
    if (p.empty_anchor_links > 0) c.push("empty_anchor");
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
  // Flag almost every WordPress/builder page, so they're listed as minor and never count against a page.
  const SOFT = new Set(["low_text_ratio", "empty_anchor"]);
  const sev = (code: string) => (SOFT.has(code) ? "notice" : issueInfo(code)?.severity);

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
    return [{ code, title: info.title, text: text.charAt(0).toUpperCase() + text.slice(1), severity: level(sev(code)), fix: info.fix }];
  });
  if (cwv && !cwv.pass) {
    // Name what actually failed (Google's mobile checks: load time, layout shift, response to taps).
    const why: string[] = [];
    if (cwv.lcp != null && cwv.lcp > 2500) why.push(`takes ${(cwv.lcp / 1000).toFixed(1)}s to show its main content (Google's target is 2.5s)`);
    if (cwv.cls != null && cwv.cls > 0.1) why.push(`moves around while it loads (layout shift ${cwv.cls}, Google's target is 0.1)`);
    const slowTap = cwv.inp != null ? cwv.inp > 200 : cwv.tbt != null && cwv.tbt > 200;
    if (slowTap) why.push(cwv.inp != null ? `reacts slowly to taps (${cwv.inp}ms, Google's target is 200ms)` : `is busy loading scripts and reacts slowly to taps (${cwv.tbt}ms blocked, Google's target is 200ms)`);
    const fix = [cwv.lcp != null && cwv.lcp > 2500 ? "compress images and use caching or a CDN" : "", cwv.cls != null && cwv.cls > 0.1 ? "give images, ads and embeds a fixed size" : "", slowTap ? "remove or delay unused scripts" : ""].filter(Boolean).join("; ");
    issues.push({ code: "slow_mobile", title: "Fails Google's mobile checks", text: `On mobile, the home page ${why.length ? why.join(" and ") : "doesn't pass Google's speed checks"}.`, severity: why.length ? "high" : "medium", fix: fix ? fix.charAt(0).toUpperCase() + fix.slice(1) + "." : "Compress images, remove unused scripts and use caching or a CDN." });
  }
  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  issues.sort((a, b) => order[a.severity] - order[b.severity]);
  // AI search health: the Site audit's formula (can AI crawlers read and understand each page?).
  const c = checks as Record<string, any>;
  const aiPage = (p: P) => [!p.noindex, p.word_count >= 150, !!p.title.trim(), !!p.meta_description.trim(), p.h1_count >= 1, p.schema_types.length > 0 && p.schema_errors === 0].filter(Boolean).length / 6;
  const blockedAi: string[] = c.blocked_ai_bots ?? [];
  const aiHealth = Math.max(0, Math.min(100, Math.round((pages.reduce((s2, p) => s2 + aiPage(p), 0) / pages.length) * 100 - Math.min(40, blockedAi.length * 10) - (c.llms_txt === false ? 3 : 0))));
  const blockedSearch: string[] = c.blocked_search_bots ?? [];
  const LABELS: Record<string, string> = { "ChatGPT-User": "ChatGPT", "OAI-SearchBot": "ChatGPT search", GPTBot: "OpenAI (GPTBot)", "Google-Extended": "Gemini", PerplexityBot: "Perplexity", ClaudeBot: "Claude", Googlebot: "Google Search", Bingbot: "Bing" };
  const bots = [...AI_BOTS, ...SEARCH_BOTS].map((b) => ({ name: b, label: LABELS[b] ?? b, blocked: blockedAi.includes(b) || blockedSearch.includes(b) }));

  // Pages checked, by state; issue counts by severity (one per affected page, plus site-wide).
  const pathOfUrl = (u: string) => { try { return new URL(u).pathname; } catch { return "/"; } };
  const isBlocked = (p: P) => p.noindex || (c.disallow ?? []).some((r: string) => ruleMatches(r, pathOfUrl(p.url)));
  const serious = (codes: string[]) => codes.some((x) => sev(x) === "error" || sev(x) === "warning");
  const pageStats = { healthy: 0, issues: 0, broken: failed.length, redirected: 0, blocked: 0 };
  pages.forEach((p, i) => {
    if (isBlocked(p)) pageStats.blocked++;
    else if (p.redirected) pageStats.redirected++;
    else if (serious(perPage[i])) pageStats.issues++;
    else pageStats.healthy++;
  });
  const all = perPage.flat().concat(siteCodes);
  const counts = { errors: all.filter((x) => sev(x) === "error").length, warnings: all.filter((x) => sev(x) === "warning").length, notices: all.filter((x) => sev(x) === "notice").length };

  return { score, pages: perPage.length, issues, mobile: cwv ? { lcp: cwv.lcp ?? null, pass: cwv.pass, cls: cwv.cls, inp: cwv.inp, tbt: cwv.tbt } : null, aiHealth, bots, pageStats, counts, llmsTxt: typeof c.llms_txt === "boolean" ? c.llms_txt : null };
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
