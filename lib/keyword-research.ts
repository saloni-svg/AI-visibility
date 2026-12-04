import { estimateDifficulty, estimateIntent, intentFromWords } from "./keyword-estimates";
import { COUNTRIES, CURRENCIES, labsCovers, type CountryCode } from "./countries";
import { dataForSeo, hasDataForSeo } from "./dataforseo";
import { config, requireEnv } from "./env";
import { postJson } from "./http";
import { cleanResultUrl, resolveSerpUrls } from "./serp-links";
import { keywordIdeas, keywordMetrics, metricsSource, plannerKey, type PlannerMetrics } from "./keyword-planner";
import { db } from "./supabase";

// Keyword Overview: everything about one keyword in one country. Search volume, CPC and trend from
// Google Keyword Planner only; DataForSEO for the rest (Labs ideas/difficulty/intent, live Google
// results), plus GPT for keyword clusters. Where DataForSEO offers several figures, the one closest to Semrush's is used.
// Saved and reused for 7 days.

export type Idea = { keyword: string; volume: number | null; kd: number | null; cpc: number | null; intent: string | null };
export type SerpRow = {
  position: number; url: string; domain: string; title: string; type: string;
  traffic: number | null; keywords: number | null; rank: number | null; refDomains: number | null; backlinks: number | null;
};
export type Ad = { title: string; description: string; url: string; domain: string };
export type Pla = { title: string; price: string | null; seller: string | null; url: string | null };
export type KeywordReport = {
  keyword: string; country: CountryCode; device: "desktop" | "mobile"; createdAt: string;
  // currency: what cpc values are in (reports saved before this field existed are USD);
  // usdRate: the dollar rate used, so CPCs can be shown in another currency.
  // advertisers: domains seen bidding on the keyword (older reports only).
  volume: number | null; cpc: number | null; currency?: string; usdRate?: number; competition: number | null; advertisers?: number | null; trend: { month: string; volume: number }[];
  globalVolume: number | null; byCountry: { code: string; volume: number }[];
  kd: number | null; intents: string[];
  // Free RyzeIQ estimates, used only where DataForSEO has no figure (e.g. Kuwait):
  // kdEstimate replaces kd, intentEstimated marks intents[0] as our estimate.
  kdEstimate?: "Easy" | "Medium" | "Hard" | null; intentEstimated?: boolean;
  variations: { total: number; totalVolume: number; items: Idea[] };
  questions: { total: number; totalVolume: number; items: Idea[] };
  clusters: { pillar: string; pages: { title: string; keywords: string[] }[] };
  serp: { results: number | null; features: string[]; rows: SerpRow[]; backlinksAvailable: boolean };
  ads: Ad[]; pla: Pla[];
  problems: string[];
  // Shown instead of empty cards when the data provider doesn't track this keyword.
  notice?: string;
  // Where the metrics came from, shown next to the date.
  source?: string;
};

const QUESTION_WORDS = "how|what|why|which|who|whom|whose|where|when|is|are|can|could|do|does|did|should|will|would|was|were";

const MAX_AGE = 7 * 86_400_000;

export async function getReport(keyword: string, country: CountryCode, device: "desktop" | "mobile", refresh = false): Promise<KeywordReport | null> {
  const kw = keyword.trim().toLowerCase().replace(/\s+/g, " ");
  if (!refresh) {
    const { data } = await db().from("keyword_research").select("data, created_at").eq("keyword", kw).eq("country", country).eq("device", device).maybeSingle();
    // Saved with Google's google.com/goto redirect links instead of real addresses: build it again.
    if (data && ((data.data as KeywordReport).serp?.rows ?? []).some((r) => /\/\/(www\.)?google\.[a-z.]+\/(goto|url)\?/.test(r.url))) return null;
    // Google's results failed when it was saved (e.g. DataForSEO balance used up): try again, at
    // most every 10 minutes (a failed attempt costs nothing).
    const failed = data && ((data.data as KeywordReport).problems ?? []).some((p) => p.startsWith("SERP:"));
    if (failed && Date.now() - new Date(data.created_at).getTime() > 10 * 60_000) return null;
    if (data) return withEstimates(data.data as KeywordReport); // old data too; the page offers "Update metrics"
  }
  return null;
}

// Keyword ideas in the same script as the searched keyword: Google Keyword Planner returns Arabic
// searches for Gulf countries even when asked for English, so an English search shows English
// ideas only (and an Arabic search Arabic ones).
const ARABIC = /[\u0600-\u06FF]/;
const sameScript = (seed: string) => (text: string) => ARABIC.test(seed) === ARABIC.test(text);

// RyzeIQ's free difficulty and intent estimates where DataForSEO gave none, also for reports
// saved before the estimates existed.
export function withEstimates(r: KeywordReport): KeywordReport {
  const out = { ...r };
  if (out.kd === null && !out.kdEstimate) out.kdEstimate = estimateDifficulty((out.serp?.rows ?? []).slice(0, 10), null);
  if (!out.intents?.length) {
    const own = estimateIntent(out.keyword, { features: out.serp?.features ?? [], ads: out.ads?.length ?? 0, topDomain: out.serp?.rows?.[0]?.domain ?? null,
      // Without Google's results, "competition" is Google Ads' advertiser competition (Keyword Planner).
      adCompetition: out.serp?.rows?.length ? null : out.competition });
    if (own) { out.intents = [own]; out.intentEstimated = true; }
  }
  const fill = (i: Idea): Idea => (i.intent ? i : { ...i, intent: intentFromWords(i.keyword) });
  const same = sameScript(out.keyword);
  const keep = (g: { total: number; totalVolume: number; items: Idea[] }) => {
    const items = g.items.filter((i) => same(i.keyword)).map(fill);
    const removed = g.items.length - items.length;
    return removed ? { total: Math.max(items.length, g.total - removed), totalVolume: items.reduce((a, i) => a + (i.volume ?? 0), 0), items } : { ...g, items };
  };
  if (out.variations) out.variations = keep(out.variations);
  if (out.questions) out.questions = keep(out.questions);
  if (out.clusters?.pages?.length) {
    out.clusters = { ...out.clusters, pages: out.clusters.pages
      .map((pg) => ({ ...pg, keywords: pg.keywords.filter(same) }))
      .filter((pg) => pg.keywords.length && same(pg.title)) };
  }
  return out;
}

export async function buildReport(keyword: string, country: CountryCode, device: "desktop" | "mobile"): Promise<KeywordReport> {
  if (!hasDataForSeo()) throw new Error("Keyword research needs DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in .env.");
  const kw = keyword.trim().toLowerCase().replace(/\s+/g, " ");
  const loc = { location_code: COUNTRIES[country].locationCode, language_code: "en" };
  const problems: string[] = [];
  const safe = <T,>(label: string, p: Promise<T>, fallback: T) => p.catch((e) => { problems.push(`${label}: ${(e as Error).message}`); return fallback; });

  const [google, serp, rate] = await Promise.all([
    googleData(kw, loc),
    // resolve_goto_urls: DataForSEO turns Google's google.com/goto redirect links into the real page
    // addresses (slower: 1-2 minutes instead of ~20 s, same price).
    safe("SERP", dataForSeo("serp/google/organic/live/advanced", [{ keyword: kw, ...loc, device, depth: 30, resolve_goto_urls: true }], 170_000).then((r) => r.tasks[0].result?.[0] ?? null), null),
    usdRate(COUNTRIES[country].currency),
  ]);
  // Search volume, average CPC and monthly trend only from Google Keyword Planner (our Google Ads
  // API access) for the keyword, its variations and questions, and worldwide. Not connected or
  // failed = left blank (never DataForSEO's figures).
  let planned: Map<string, PlannerMetrics> | null = null;
  let plannedWorld: PlannerMetrics | null = null;
  if (await metricsSource()) {
    planned = await safe("Keyword Planner",
      keywordMetrics([kw, ...google.ideas.map((i) => i.keyword), ...google.questions.map((i) => i.keyword)], loc.location_code), null);
    plannedWorld = planned ? (await keywordMetrics([kw], null).catch(() => null))?.get(kw) ?? null : null;
  } else {
    problems.push("Search volume & CPC: connect Google Ads (Keyword Planner).");
  }
  const p = planned?.get(kw) ?? null;
  if (planned) {
    const fill = (i: Idea): Idea => { const m = planned!.get(plannerKey(i.keyword)); return m ? { ...i, volume: m.volume, cpc: m.cpc } : i; };
    google.ideas = google.ideas.map(fill);
    google.questions = google.questions.map(fill);
  }

  // DataForSEO prices are in USD; saved in the country's currency (USD if the rate is unavailable).
  const currency = rate === null ? "USD" : COUNTRIES[country].currency;
  const money = (usd: number | null | undefined) => (usd === null || usd === undefined ? null : Math.round(usd * (rate ?? 1) * 100) / 100);

  // Volume: Google Ads' 12-month average, already on Google's (and Semrush's) volume steps.
  const volume: number | null = p ? p.volume : null;
  const cpcUsd = p ? p.cpc : null;

  // ---- Keyword ideas: variations and questions (both singular and plural forms) ----
  const dedupe = (list: Idea[]) => {
    const seen = new Map<string, Idea>();
    for (const i of list) if (i.keyword !== kw && !seen.has(i.keyword)) seen.set(i.keyword, { ...i, cpc: money(i.cpc) });
    return [...seen.values()].sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));
  };
  const wordIntent = (i: Idea): Idea => (i.intent ? i : { ...i, intent: intentFromWords(i.keyword) });
  const ideas = dedupe(google.ideas).map(wordIntent);
  const questions = dedupe(google.questions).map(wordIntent);
  const sum = (l: Idea[]) => l.reduce((s, i) => s + (i.volume ?? 0), 0);
  // The keyword itself counts as one of its variations, as in Semrush.
  const variations = volume !== null
    ? [{ keyword: kw, volume, kd: google.kd, cpc: money(cpcUsd), intent: google.intent ?? intentFromWords(kw) }, ...ideas].sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))
    : ideas;

  // ---- Global volume: Google's worldwide total, split by each country's clickstream share ----
  const world = plannedWorld?.volume ?? null;
  const globalVolume = world;
  // Only each country's share comes from DataForSEO; the numbers are Keyword Planner's worldwide total.
  const byCountry = world == null ? [] : ((google.split?.country_distribution ?? []) as any[])
    .filter((c) => c.percentage != null)
    .map((c) => {
      const code = String(c.country_iso_code ?? "").toUpperCase();
      // The selected country shows the same number as the Volume card.
      if (code === country && volume !== null) return { code, volume };
      return { code, volume: Math.round((world * c.percentage) / 100) };
    })
    .filter((c) => c.code).sort((a, b) => b.volume - a.volume);

  // ---- SERP ----
  const items: any[] = serp?.items ?? [];
  // Top 30 only: DataForSEO charges per page of 10 results, and traffic estimates are bought per result.
  const organic = items.filter((i) => i.type === "organic").slice(0, 30);
  // Any redirect links DataForSEO couldn't resolve: the free converter (up to 40 s), otherwise
  // the address from the result's breadcrumb. Done before looking up traffic and backlinks.
  await resolveSerpUrls(organic, { limitMs: 40_000 });
  for (const i of organic) if (typeof i.url === "string") i.url = cleanResultUrl(i.url);
  const urls = organic.map((i) => String(i.url));
  const [traffic, backlinks] = await Promise.all([
    urls.length && labsCovers(loc.location_code) // Labs has no traffic estimates for some countries (e.g. Kuwait)
      ? safe("Search traffic", dataForSeo("dataforseo_labs/google/bulk_traffic_estimation/live", [{ targets: urls, ...loc, item_types: ["organic"] }], 60_000)
        .then((r) => new Map<string, { etv: number; count: number }>(((r.tasks[0].result?.[0]?.items ?? []) as any[]).map((t) => [t.target, { etv: t.metrics?.organic?.etv ?? 0, count: t.metrics?.organic?.count ?? 0 }]))),
        new Map<string, { etv: number; count: number }>())
      : Promise.resolve(new Map<string, { etv: number; count: number }>()),
    // Page authority, referring domains, backlinks: needs the DataForSEO Backlinks API (a separate subscription).
    urls.length
      ? Promise.all([
          dataForSeo("backlinks/bulk_ranks/live", [{ targets: urls }], 60_000),
          dataForSeo("backlinks/bulk_referring_domains/live", [{ targets: urls }], 60_000),
          dataForSeo("backlinks/bulk_backlinks/live", [{ targets: urls }], 60_000),
        ]).then(([ranks, refs, links]) => {
          const m = new Map<string, { rank: number | null; refDomains: number | null; backlinks: number | null }>();
          const get = (u: string) => m.get(u) ?? m.set(u, { rank: null, refDomains: null, backlinks: null }).get(u)!;
          for (const i of ranks.tasks[0].result?.[0]?.items ?? []) get(i.target).rank = i.rank ?? null;
          for (const i of refs.tasks[0].result?.[0]?.items ?? []) get(i.target).refDomains = i.referring_domains ?? null;
          for (const i of links.tasks[0].result?.[0]?.items ?? []) get(i.target).backlinks = i.backlinks ?? null;
          return m;
        }).catch(() => null)
      : Promise.resolve(null),
  ]);

  const rows: SerpRow[] = organic.map((i) => {
    const t = traffic.get(String(i.url));
    const b = backlinks?.get(String(i.url));
    return {
      position: i.rank_group, url: i.url, domain: String(i.domain ?? "").replace(/^www\./, ""), title: i.title ?? "", type: "organic",
      traffic: t ? Math.round(t.etv) : null, keywords: t?.count ?? null,
      // Backlinks API "rank" is 0-1000; shown on a 0-100 scale like authority scores.
      rank: b?.rank !== null && b?.rank !== undefined ? Math.round(b.rank / 10) : null, refDomains: b?.refDomains ?? null, backlinks: b?.backlinks ?? null,
    };
  });

  // Where DataForSEO gave no difficulty or intent for the keyword: RyzeIQ's own free estimates.
  const serpFeatures = [...new Set(items.map((i) => String(i.type)).filter((t) => t !== "organic"))];
  const kdEstimate = google.kd === null ? estimateDifficulty(rows.slice(0, 10), p?.competition ?? null) : null;
  const ownIntent = google.intent ? null as null | string
    : estimateIntent(kw, { features: serpFeatures, ads: items.filter((i) => i.type === "paid").length, topDomain: rows[0]?.domain ?? null });
  const ads: Ad[] = items.filter((i) => i.type === "paid").slice(0, 10).map((i) => ({
    title: i.title ?? "", description: i.description ?? "", url: i.url ?? "", domain: String(i.domain ?? "").replace(/^www\./, ""),
  }));
  const pla: Pla[] = items.filter((i) => i.type === "google_shopping" || i.type === "popular_products")
    .flatMap((i) => (i.items ?? []).map((p: any) => ({ title: p.title ?? "", price: p.price?.displayed_price ?? (p.price?.current ? `${p.price.currency ?? ""} ${p.price.current}` : null), seller: p.seller ?? p.source ?? null, url: p.url ?? null })))
    .slice(0, 12);

  // ---- Keyword strategy: GPT groups the top variations into subpages under one pillar ----
  const clusters = ideas.length >= 6
    ? await safe("Keyword strategy", clusterIdeas(kw, ideas.slice(0, 80)), { pillar: kw, pages: [] })
    : { pillar: kw, pages: [] };

  const report: KeywordReport = {
    keyword: kw, country, device, createdAt: new Date().toISOString(),
    volume, cpc: money(cpcUsd), currency, usdRate: rate ?? 1,
    // Competitive density: ads actually showing on Google for the keyword (0 = none, 1 = a full
    // page of 8), which tracks Semrush's advertiser-based density; Google's competition otherwise.
    competition: serp ? Math.min(1, Math.round((ads.length / 8) * 100) / 100)
      : p?.competition != null ? p.competition / 100 : null,
    trend: p?.trend ?? [],
    globalVolume, byCountry,
    kd: google.kd, intents: [google.intent ?? ownIntent].filter(Boolean) as string[],
    kdEstimate, intentEstimated: !!ownIntent,
    variations: { total: Math.max(google.ideasTotal + (volume !== null ? 1 : 0), variations.length), totalVolume: sum(variations), items: variations },
    questions: { total: Math.max(google.questionsTotal, questions.length), totalVolume: sum(questions), items: questions },
    clusters,
    serp: {
      results: serp?.se_results_count ?? null,
      features: [...new Set(items.map((i) => String(i.type)).filter((t) => t !== "organic"))],
      rows, backlinksAvailable: !!backlinks,
    },
    ads, pla, problems,
    source: planned
      ? "Google Keyword Planner (volume & CPC), DataForSEO (everything else)"
      : "DataForSEO (volume & CPC unavailable: Google Keyword Planner not connected)",
    notice: !volume && !ideas.length
      ? `No search data for "${kw}" in ${COUNTRIES[country].name}: it's searched too rarely to be tracked. Try a shorter or more common phrase.`
      : undefined,
  };
  await db().from("keyword_research").upsert({ keyword: kw, country, device, data: report, created_at: report.createdAt }, { onConflict: "keyword,country,device" });
  return withEstimates(report);
}

// DataForSEO Labs keyword ideas, questions, intent and difficulty. DataForSEO
// only matches the exact phrase, so the singular/plural form is searched too ("home improvements"
// also finds "home improvement ..."), like Semrush's broad match. CPCs here are in USD.
async function googleData(kw: string, loc: { location_code: number; language_code: string }) {
  const first = (r: any) => r.tasks[0].result?.[0] ?? null;
  const forms = [kw, otherForm(kw)].filter((f, i, a): f is string => !!f && a.indexOf(f) === i);
  const suggestions = (limit: number, filters?: unknown[]) => Promise.all(forms.map((f) =>
    dataForSeo("dataforseo_labs/google/keyword_suggestions/live", [
      { keyword: f, ...loc, include_seed_keyword: true, limit, order_by: ["keyword_info.search_volume,desc"], ...(filters ? { filters } : {}) },
    ], 60_000).then(first).catch(() => null)));
  const covered = labsCovers(loc.location_code);
  const [split, ideaSets, questionSets] = await Promise.all([
    // Clickstream data is only used for each country's share; its own totals run far too low.
    dataForSeo("keywords_data/clickstream_data/global_search_volume/live", [{ keywords: [kw] }], 45_000).then((r) => r.tasks[0].result?.[0]?.items?.[0] ?? null).catch(() => null),
    // Not bought for countries DataForSEO Labs doesn't cover: they come back empty.
    // 100 ideas and 50 questions: DataForSEO charges per keyword returned, and the page shows 5 of each
    // (the content plan uses up to 80). The total count still comes from DataForSEO's total_count.
    covered ? suggestions(100) : Promise.resolve([] as any[]),
    covered ? suggestions(50, [["keyword", "regex", `^(${QUESTION_WORDS})[ ]`]]) : Promise.resolve([] as any[]),
  ]);
  // The keyword's own difficulty and intent come with the ideas call (its seed keyword data), so
  // they need no separate DataForSEO calls.
  const seed = ideaSets[0]?.seed_keyword_data
    ?? (ideaSets as any[]).flatMap((r) => r?.items ?? []).find((i: any) => String(i.keyword).toLowerCase() === kw) ?? null;
  const seedKd = (seed?.keyword_properties?.keyword_difficulty ?? null) as number | null;
  const seedIntent = (seed?.search_intent_info?.main_intent ?? null) as string | null;
  // DataForSEO Labs doesn't cover this country (e.g. Kuwait): ideas and questions from Google
  // Keyword Planner's own idea list instead.
  if (!labsCovers(loc.location_code)) {
    const planner = (await keywordIdeas(kw, loc.location_code).catch(() => [])).filter((i) => sameScript(kw)(i.keyword));
    const ideas: Idea[] = planner.map((i) => ({ keyword: i.keyword, volume: null, kd: null, cpc: null, intent: null }));
    const questions = ideas.filter((i) => new RegExp(`^(${QUESTION_WORDS}) `).test(i.keyword));
    return { split, ideas, ideasTotal: ideas.length, questions, questionsTotal: questions.length, intent: null as string | null, kd: null as number | null };
  }
  // Volume and CPC are filled in from Google Keyword Planner afterwards, never from DataForSEO.
  const toIdeas = (sets: any[]): Idea[] => sets.flatMap((r) => (r?.items ?? []) as any[]).map((i) => ({
    keyword: i.keyword, volume: null, kd: i.keyword_properties?.keyword_difficulty ?? null,
    cpc: null, intent: i.search_intent_info?.main_intent ?? null,
  }));
  const total = (sets: any[]) => sets.reduce((s, r) => s + (r?.total_count ?? 0), 0);
  return {
    split,
    ideas: toIdeas(ideaSets), ideasTotal: total(ideaSets) as number,
    questions: toIdeas(questionSets), questionsTotal: total(questionSets) as number,
    intent: seedIntent,
    kd: seedKd,
  };
}

// The singular/plural twin of the last word: "home improvements" <-> "home improvement".
function otherForm(kw: string): string | null {
  const m = kw.match(/^(.*?)([a-z]+)$/);
  if (!m || m[2].length < 3) return null;
  const [, head, w] = m;
  if (/ies$/.test(w)) return `${head}${w.slice(0, -3)}y`;
  if (/(ss|us|is)$/.test(w)) return null; // "glass", "status", "analysis"
  if (/(ches|shes|xes|sses)$/.test(w)) return `${head}${w.slice(0, -2)}`;
  if (/s$/.test(w)) return `${head}${w.slice(0, -1)}`;
  if (/[^aeiou]y$/.test(w)) return `${head}${w.slice(0, -1)}ies`;
  if (/(ch|sh|x)$/.test(w)) return `${head}${w}es`;
  return `${head}${w}s`;
}

// How many units of each currency one US dollar buys (refreshed daily); null if the rates can't be fetched.
export async function usdRates(): Promise<Record<string, number> | null> {
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(10_000), next: { revalidate: 86_400 } } as RequestInit);
    const rates = (await res.json())?.rates;
    if (!rates) return null;
    return Object.fromEntries(CURRENCIES.filter((c) => typeof rates[c] === "number").map((c) => [c, rates[c] as number]));
  } catch {
    return null;
  }
}

async function usdRate(currency: string): Promise<number | null> {
  if (currency === "USD") return 1;
  return (await usdRates())?.[currency] ?? null;
}

async function clusterIdeas(seed: string, ideas: Idea[]) {
  const raw = await postJson(
    "https://api.openai.com/v1/chat/completions",
    { Authorization: `Bearer ${requireEnv("OPENAI_API_KEY")}` },
    {
      model: config.models.parser,
      messages: [
        {
          role: "system",
          content: "You plan a content strategy. Group the keywords into 3-6 subpages that sit under one pillar page for the seed keyword. Each subpage gets a short title (a keyword-like phrase) and the keywords it should target. Use only keywords from the list.",
        },
        { role: "user", content: `Seed: ${seed}\nKeywords (volume):\n${ideas.map((i) => `${i.keyword} (${i.volume ?? 0})`).join("\n")}` },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "clusters", strict: true,
          schema: {
            type: "object", additionalProperties: false, required: ["pages"],
            properties: { pages: { type: "array", items: { type: "object", additionalProperties: false, required: ["title", "keywords"], properties: { title: { type: "string" }, keywords: { type: "array", items: { type: "string" } } } } } },
          },
        },
      },
    },
  );
  const { pages } = JSON.parse(raw.choices[0].message.content) as { pages: { title: string; keywords: string[] }[] };
  return { pillar: seed, pages: pages.slice(0, 6) };
}

// Most recently researched keywords (newest first), for "recent searches" and the default view.
export async function recentReports(limit = 8) {
  const { data } = await db().from("keyword_research").select("keyword, country, device, created_at")
    .order("created_at", { ascending: false }).limit(limit);
  return (data ?? []) as { keyword: string; country: CountryCode; device: "desktop" | "mobile"; created_at: string }[];
}
