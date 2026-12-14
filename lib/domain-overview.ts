import { COUNTRIES, labsCovers, type CountryCode } from "./countries";
import { dataForSeo, hasDataForSeo } from "./dataforseo";
import { keywordMetrics, metricsSource, plannerKey } from "./keyword-planner";
import { findBrand } from "./brands";
import { loadOverview } from "./overview";
import { db } from "./supabase";

// Domain Overview: one website at a glance in one country. Organic and paid estimates, keywords,
// competitors and top pages from DataForSEO Labs; authority, backlinks, anchors and referring domains
// from DataForSEO Backlinks. Search volume and CPC of the keywords come only from Google Keyword
// Planner. Saved and reused (table domain_overview, migration 0016; marked old after 30 days).
// The 12-month traffic trend and the backlink details (anchors, referring domains, history) are
// bought only when someone opens them (loadDomainSection): they're the priciest parts.

export type DomainKeyword = {
  keyword: string; position: number; url: string; traffic: number; volume: number | null; cpc: number | null;
  kd: number | null; intent: string | null; change: "new" | "up" | "down" | null;
};
export type PaidKeyword = { keyword: string; position: number; url: string; title: string; description: string };
export type DomainReport = {
  domain: string; country: CountryCode; createdAt: string;
  authority: number | null; // 0-100 (DataForSEO domain rank / 10)
  organic: {
    keywords: number; traffic: number; trafficCost: number;
    positions: { label: string; count: number }[];
    moves: { new: number; up: number; down: number; lost: number };
  };
  paid: { keywords: number; traffic: number; cost: number };
  trend: { month: string; traffic: number; keywords: number; paid: number }[];
  byCountry: { code: string; traffic: number; keywords: number }[];
  topKeywords: DomainKeyword[];
  intents: { intent: string; keywords: number; traffic: number }[];
  competitors: { domain: string; common: number; keywords: number; traffic: number }[];
  paidKeywords: PaidKeyword[];
  topPages: { url: string; traffic: number; keywords: number }[];
  backlinks: {
    total: number; refDomains: number; refDomainsNofollow: number; refPages: number; refPagesNofollow: number;
    spamScore: number | null; firstSeen: string | null;
    history: { month: string; backlinks: number; refDomains: number }[];
    anchors: { anchor: string; refDomains: number; backlinks: number }[];
    referringDomains: { domain: string; authority: number | null; backlinks: number; firstSeen: string | null }[];
    tlds: { tld: string; count: number }[];
  } | null;
  volumeSource: "google_ads" | null;
  // Sections not bought yet: the page loads them on request.
  later?: { trend?: boolean; backlinks?: boolean };
  problems: string[];
  // Set when DataForSEO Labs doesn't cover the country (e.g. Kuwait): only backlinks and
  // traffic by country are available.
  notice?: string;
};

// Live extras from RyzeIQ's own data (not saved with the report).
export type DomainExtras = {
  ai: { score: number | null; band: string; mentions: number; citations: number; checkedAt: string } | null;
  gsc: { clicks: number; impressions: number; from: string; to: string } | null;
};

const MAX_AGE = 30 * 86_400_000;

// Google location codes for countries are 2000 + the ISO 3166 numeric code.
const ISO_NUMERIC: Record<number, string> = {
  840: "US", 356: "IN", 826: "GB", 36: "AU", 124: "CA", 276: "DE", 250: "FR", 724: "ES", 380: "IT", 528: "NL", 76: "BR", 484: "MX",
  392: "JP", 410: "KR", 702: "SG", 784: "AE", 682: "SA", 554: "NZ", 710: "ZA", 372: "IE", 752: "SE", 578: "NO", 208: "DK", 246: "FI",
  756: "CH", 40: "AT", 56: "BE", 616: "PL", 620: "PT", 300: "GR", 792: "TR", 643: "RU", 804: "UA", 32: "AR", 152: "CL", 170: "CO",
  604: "PE", 608: "PH", 360: "ID", 458: "MY", 764: "TH", 704: "VN", 586: "PK", 50: "BD", 144: "LK", 818: "EG", 566: "NG", 404: "KE",
  376: "IL", 344: "HK", 158: "TW", 156: "CN", 116: "KH", 524: "NP", 634: "QA", 414: "KW", 512: "OM", 48: "BH", 203: "CZ", 348: "HU",
  642: "RO", 100: "BG", 191: "HR", 688: "RS", 703: "SK", 705: "SI", 233: "EE", 428: "LV", 440: "LT", 196: "CY", 470: "MT", 352: "IS",
  442: "LU", 400: "JO", 422: "LB", 504: "MA", 788: "TN", 12: "DZ", 288: "GH", 834: "TZ", 800: "UG", 716: "ZW", 894: "ZM", 862: "VE",
  218: "EC", 858: "UY", 600: "PY", 68: "BO", 188: "CR", 591: "PA", 320: "GT", 214: "DO", 630: "PR", 388: "JM", 780: "TT",
};
const countryOf = (locationCode: number) => ISO_NUMERIC[locationCode - 2000] ?? null;

const clean = (d: string) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];

export async function getDomainReport(domain: string, country: CountryCode): Promise<{ report: DomainReport | null; saved: boolean }> {
  const { data, error } = await db().from("domain_overview").select("data, created_at").eq("domain", clean(domain)).eq("country", country).maybeSingle();
  if (error) return { report: null, saved: false }; // table not created yet (migration 0016)
  return { report: (data?.data as DomainReport) ?? null, saved: true };
}

export const isStale = (r: DomainReport) => Date.now() - new Date(r.createdAt).getTime() > MAX_AGE;

export async function recentDomains(limit = 8) {
  const { data } = await db().from("domain_overview").select("domain, country, created_at").order("created_at", { ascending: false }).limit(limit);
  return (data ?? []) as { domain: string; country: CountryCode; created_at: string }[];
}

export async function buildDomainReport(input: string, country: CountryCode): Promise<{ report: DomainReport; saved: boolean }> {
  if (!hasDataForSeo()) throw new Error("Domain overview needs DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in .env.");
  const domain = clean(input);
  const loc = { location_code: COUNTRIES[country].locationCode, language_code: "en" };
  const problems: string[] = [];
  const safe = <T,>(label: string, p: Promise<T>, fallback: T) => p.catch((e) => { problems.push(`${label}: ${(e as Error).message}`); return fallback; });
  const result = (r: any) => r?.tasks?.[0]?.result?.[0] ?? null;
  // Labs lookups for one country are skipped where Labs has no data for it (they'd only fail).
  const covered = labsCovers(loc.location_code);
  const labs = (path: string, task: object) => ("location_code" in task && !covered)
    ? Promise.resolve(null)
    : dataForSeo(`dataforseo_labs/google/${path}/live`, [{ target: domain, ...task }], 60_000).then(result);
  const links = (path: string, task: object) => dataForSeo(`backlinks/${path}/live`, [{ target: domain, ...task }], 60_000).then(result);

  const none = Promise.resolve(null as any);
  const [overview, allCountries, history, ranked, paidRanked, competitors, pages, summary, anchors, refDomains, blHistory] = await Promise.all([
    safe("Organic overview", labs("domain_rank_overview", loc), null),
    safe("Countries", labs("domain_rank_overview", { language_code: "en" }), null),
    none, // traffic trend: on request
    safe("Keywords", labs("ranked_keywords", { ...loc, limit: 500, item_types: ["organic"], order_by: ["ranked_serp_element.serp_item.etv,desc"] }), null),
    safe("Paid keywords", labs("ranked_keywords", { ...loc, limit: 20, item_types: ["paid"] }), null),
    safe("Competitors", labs("competitors_domain", { ...loc, limit: 12, exclude_top_domains: true }), null),
    safe("Top pages", labs("relevant_pages", { ...loc, limit: 10, order_by: ["metrics.organic.etv,desc"] }), null),
    safe("Backlinks", links("summary", { include_subdomains: true }), null),
    none, none, none, // anchors, referring domains, backlink history: on request
  ]);

  const org = overview?.items?.[0]?.metrics?.organic ?? {};
  const paid = overview?.items?.[0]?.metrics?.paid ?? {};
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

  // ---- Keywords, with Google Keyword Planner volume and CPC (never DataForSEO's) ----
  const items: any[] = ranked?.items ?? [];
  const intentOf = (i: any) => i.keyword_data?.search_intent_info?.main_intent ?? null;
  const top = items.slice(0, 100);
  const source = await metricsSource();
  const planner = source
    ? await safe("Keyword Planner", keywordMetrics(top.map((i) => i.keyword_data.keyword), loc.location_code), null)
    : null;
  if (!source) problems.push("Search volume & CPC: connect Google Ads (Keyword Planner) on the Keyword overview page.");
  const topKeywords: DomainKeyword[] = top.map((i) => {
    const s = i.ranked_serp_element?.serp_item ?? {};
    const m = planner?.get(plannerKey(i.keyword_data.keyword));
    const ch = s.rank_changes ?? {};
    return {
      keyword: i.keyword_data.keyword, position: s.rank_group ?? 0, url: s.url ?? "", traffic: Math.round(n(s.etv)),
      volume: m ? m.volume : null, cpc: m?.cpc ?? null,
      kd: i.keyword_data?.keyword_properties?.keyword_difficulty ?? null, intent: intentOf(i),
      change: ch.is_new ? "new" : ch.is_up ? "up" : ch.is_down ? "down" : null,
    };
  });
  const intentMap = new Map<string, { keywords: number; traffic: number }>();
  for (const i of items) {
    const k = intentOf(i) ?? "unknown";
    const e = intentMap.get(k) ?? { keywords: 0, traffic: 0 };
    e.keywords++; e.traffic += n(i.ranked_serp_element?.serp_item?.etv);
    intentMap.set(k, e);
  }

  const bl = summary;
  const report: DomainReport = {
    domain, country, createdAt: new Date().toISOString(),
    authority: bl?.rank != null ? Math.round(bl.rank / 10) : null,
    organic: {
      keywords: n(org.count), traffic: Math.round(n(org.etv)), trafficCost: Math.round(n(org.estimated_paid_traffic_cost)),
      positions: [
        { label: "Top 3", count: n(org.pos_1) + n(org.pos_2_3) },
        { label: "4–10", count: n(org.pos_4_10) },
        { label: "11–20", count: n(org.pos_11_20) },
        { label: "21–50", count: n(org.pos_21_30) + n(org.pos_31_40) + n(org.pos_41_50) },
        { label: "51–100", count: n(org.pos_51_60) + n(org.pos_61_70) + n(org.pos_71_80) + n(org.pos_81_90) + n(org.pos_91_100) },
      ],
      moves: { new: n(org.is_new), up: n(org.is_up), down: n(org.is_down), lost: n(org.is_lost) },
    },
    paid: { keywords: n(paid.count), traffic: Math.round(n(paid.etv)), cost: Math.round(n(paid.estimated_paid_traffic_cost)) },
    trend: ((history?.items ?? []) as any[])
      .map((h) => ({ month: `${h.year}-${String(h.month).padStart(2, "0")}`, traffic: Math.round(n(h.metrics?.organic?.etv)), keywords: n(h.metrics?.organic?.count), paid: Math.round(n(h.metrics?.paid?.etv)) }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    byCountry: ((allCountries?.items ?? []) as any[])
      .map((c) => ({ code: countryOf(c.location_code) ?? "", traffic: Math.round(n(c.metrics?.organic?.etv)), keywords: n(c.metrics?.organic?.count) }))
      .filter((c) => c.code && (c.traffic || c.keywords)).sort((a, b) => b.traffic - a.traffic || b.keywords - a.keywords).slice(0, 10),
    topKeywords,
    intents: [...intentMap].map(([intent, v]) => ({ intent, keywords: v.keywords, traffic: Math.round(v.traffic) })).sort((a, b) => b.keywords - a.keywords),
    competitors: ((competitors?.items ?? []) as any[])
      .filter((c) => clean(c.domain) !== domain)
      .map((c) => ({ domain: clean(c.domain), common: n(c.intersections), keywords: n(c.full_domain_metrics?.organic?.count), traffic: Math.round(n(c.full_domain_metrics?.organic?.etv)) }))
      .slice(0, 10),
    paidKeywords: ((paidRanked?.items ?? []) as any[]).map((i) => {
      const s = i.ranked_serp_element?.serp_item ?? {};
      return { keyword: i.keyword_data?.keyword ?? "", position: s.rank_group ?? 0, url: s.url ?? "", title: s.title ?? "", description: s.description ?? "" };
    }),
    topPages: ((pages?.items ?? []) as any[]).map((p) => ({ url: p.page_address, traffic: Math.round(n(p.metrics?.organic?.etv)), keywords: n(p.metrics?.organic?.count) })),
    backlinks: bl ? {
      total: n(bl.backlinks), refDomains: n(bl.referring_domains), refDomainsNofollow: n(bl.referring_domains_nofollow),
      refPages: n(bl.referring_pages), refPagesNofollow: n(bl.referring_pages_nofollow),
      spamScore: bl.backlinks_spam_score ?? null, firstSeen: bl.first_seen ?? null,
      history: ((blHistory?.items ?? []) as any[])
        .map((h) => ({ month: String(h.date).slice(0, 7), backlinks: n(h.backlinks), refDomains: n(h.referring_domains) }))
        .sort((a, b) => a.month.localeCompare(b.month)),
      anchors: ((anchors?.items ?? []) as any[]).map((a) => ({ anchor: a.anchor || "(empty)", refDomains: n(a.referring_domains), backlinks: n(a.backlinks) })),
      referringDomains: ((refDomains?.items ?? []) as any[]).map((r) => ({ domain: r.domain, authority: r.rank != null ? Math.round(r.rank / 10) : null, backlinks: n(r.backlinks), firstSeen: r.first_seen ?? null })),
      tlds: Object.entries((bl.referring_links_tld ?? {}) as Record<string, number>).map(([tld, count]) => ({ tld: `.${tld}`, count })).sort((a, b) => b.count - a.count).slice(0, 8),
    } : null,
    volumeSource: planner ? "google_ads" : null,
    later: { trend: covered, backlinks: !!bl },
    problems,
    notice: covered ? undefined
      : `DataForSEO's traffic and keyword database doesn't cover ${COUNTRIES[country].name} yet, so organic traffic, keywords, competitors, top pages and ads can't be shown for it. Authority, backlinks and traffic in other countries are below.`,
  };

  const { error } = await db().from("domain_overview").upsert({ domain, country, data: report, created_at: report.createdAt }, { onConflict: "domain,country" });
  return { report, saved: !error };
}

// The page's "Load" buttons: buys one deferred section for a saved report and keeps it.
export async function loadDomainSection(input: string, country: CountryCode, section: "trend" | "backlinks"): Promise<DomainReport> {
  const domain = clean(input);
  const { report } = await getDomainReport(domain, country);
  if (!report) throw new Error("Run the domain overview again first.");
  if (!report.later?.[section]) return report;
  const loc = { location_code: COUNTRIES[country].locationCode, language_code: "en" };
  const result = (r: any) => r?.tasks?.[0]?.result?.[0] ?? null;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const from = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  const out: DomainReport = { ...report, later: { ...report.later, [section]: false } };
  if (section === "trend") {
    const history = result(await dataForSeo("dataforseo_labs/google/historical_rank_overview/live", [{ target: domain, ...loc, date_from: from }], 60_000));
    out.trend = ((history?.items ?? []) as any[])
      .map((h) => ({ month: `${h.year}-${String(h.month).padStart(2, "0")}`, traffic: Math.round(n(h.metrics?.organic?.etv)), keywords: n(h.metrics?.organic?.count), paid: Math.round(n(h.metrics?.paid?.etv)) }))
      .sort((a, b) => a.month.localeCompare(b.month));
  } else if (report.backlinks) {
    const links = (path: string, task: object) => dataForSeo(`backlinks/${path}/live`, [{ target: domain, ...task }], 60_000).then(result);
    const [anchors, refDomains, blHistory] = await Promise.all([
      links("anchors", { limit: 10, order_by: ["referring_domains,desc"] }),
      links("referring_domains", { limit: 10, order_by: ["rank,desc"] }),
      links("history", { date_from: from }),
    ]);
    out.backlinks = {
      ...report.backlinks,
      history: ((blHistory?.items ?? []) as any[]).map((h) => ({ month: String(h.date).slice(0, 7), backlinks: n(h.backlinks), refDomains: n(h.referring_domains) })).sort((a, b) => a.month.localeCompare(b.month)),
      anchors: ((anchors?.items ?? []) as any[]).map((a) => ({ anchor: a.anchor || "(empty)", refDomains: n(a.referring_domains), backlinks: n(a.backlinks) })),
      referringDomains: ((refDomains?.items ?? []) as any[]).map((r) => ({ domain: r.domain, authority: r.rank != null ? Math.round(r.rank / 10) : null, backlinks: n(r.backlinks), firstSeen: r.first_seen ?? null })),
    };
  }
  await db().from("domain_overview").update({ data: out }).eq("domain", domain).eq("country", country);
  return out;
}

// RyzeIQ's own data for this domain, when it's one of your brands: AI visibility from the latest
// check, and real Google clicks from the latest SEO agent run (Search Console through Windsor.ai).
export async function domainExtras(domain: string): Promise<DomainExtras> {
  const brand = await findBrand(clean(domain)).catch(() => null);
  if (!brand) return { ai: null, gsc: null };
  const [ov, plan] = await Promise.all([
    loadOverview({ domain: brand.domain ?? clean(domain), country: "all", platform: "all" }).catch(() => null),
    db().from("seo_plans").select("data").eq("brand_id", brand.id).eq("status", "completed").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const ai = ov && ov.state === "ok"
    ? { score: ov.score, band: ov.band, mentions: ov.metrics.mentions.value, citations: ov.metrics.citations.value, checkedAt: ov.run.label }
    : null;
  const d = plan.data?.data as { gsc?: { totals: { cur: { clicks: number; impressions: number } } }; periods?: { cur: [string, string] } } | undefined;
  const gsc = d?.gsc && d.periods ? { clicks: d.gsc.totals.cur.clicks, impressions: d.gsc.totals.cur.impressions, from: d.periods.cur[0], to: d.periods.cur[1] } : null;
  return { ai, gsc };
}
