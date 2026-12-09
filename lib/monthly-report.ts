import { findBrand } from "./brands";
import { claudeJson, hasClaude } from "./claude";
import { hasKeywordCom } from "./keywordcom";
import { loadOverview } from "./overview";
import { loadRankReport } from "./rank-report";
import { db } from "./supabase";
import { agencyGbpInfo, agencyGbpLocations, GBP_PREFIX, gbpDailyRows, gbpReviews } from "./gbp-agency";
import { cleanEdits, type ReportEdits } from "./report-edits";
import { buildLeadsReport, leadOptions } from "./lead-sources";
import { hostOf, matchAccount, pickField, windsor, windsorAccounts, type WindsorAccount } from "./windsor";

// Monthly client reports, built from Windsor.ai: Google Ads, website traffic (GA4) and Search
// Console for one calendar month, compared with the month before. The data is saved in
// monthly_reports (migration 0019); lib/pdf/monthly.tsx draws the PDF from it.

export type ReportKind = "gmb" | "gsc" | "web" | "ads" | "meta" | "leads" | "ranks" | "recs" | "ai";
export const KINDS: ReportKind[] = ["gmb", "gsc", "web", "ads", "meta", "leads", "ranks", "recs", "ai"];
export const KIND_LABEL: Record<ReportKind, string> = {
  gmb: "Google Business Profile", gsc: "Search Console", web: "Website traffic", ads: "Google Ads", meta: "Meta Ads", leads: "Lead analysis",
  ranks: "Keyword Rank", recs: "Observations & Recommendations", ai: "AI Insights",
};
export type ReportSettings = {
  client_id: string; auto: boolean;
  include_gmb: boolean; include_gsc: boolean; include_web: boolean; include_ads: boolean; include_meta: boolean;
  include_ranks: boolean; include_recs: boolean; include_ai: boolean; include_leads?: boolean;
  gmb_account: string | null; gsc_account: string | null; ga4_account: string | null; ads_account: string | null; meta_account: string | null;
  leads_account?: string | null; // "ghl:<connection>" or "monday:<connection>:<board>" (migration 0027)
};
type Row = Record<string, any>;
const n = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0);
const sum = (rows: Row[], f: string) => rows.reduce((s, r) => s + n(r[f]), 0);

// ---- Months ----
export function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) };
}
export const prevMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
};
export const lastFinishedMonth = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
export const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

// ---- Google Ads ----
export type AdsReport = {
  account: string; accountName: string; currency: string; month: string; prev: string;
  totals: { cur: AdsTotals; prev: AdsTotals };
  daily: { cur: { date: string; clicks: number }[]; prev: { date: string; clicks: number }[] };
  networks: { name: string; impressions: number; clicks: number; cost: number; conversions: number }[];
  impressionShare: { campaign: string; search: number | null; display: number | null }[];
  dailyShare: { date: string; search: number | null; display: number | null }[];
  campaigns: AdsRow[];
  adGroups: (AdsRow & { campaign: string })[];
  ads: (AdsRow & { campaign: string; headlines: string[]; descriptions: string[]; url: string })[];
  calls: { time: string; status: string; areaCode: string; duration: number }[];
  keywords: (AdsRow & { match: string })[];
  problems: string[];
};
type AdsTotals = { impressions: number; clicks: number; cost: number; conversions: number; calls: number };
type AdsRow = { name: string; impressions: number; clicks: number; cost: number; conversions: number };

const NETWORK: Record<string, string> = { SEARCH: "Search", CONTENT: "Display Network", SEARCH_PARTNERS: "Search Partners", YOUTUBE_SEARCH: "YouTube", YOUTUBE_WATCH: "YouTube", MIXED: "Cross-network" };
const texts = (v: unknown): string[] => {
  if (!v) return [];
  try {
    const list = typeof v === "string" ? JSON.parse(v) : v;
    return Array.isArray(list) ? list.map((x) => String(x?.text ?? x)).filter(Boolean) : [String(v)];
  } catch { return [String(v)]; }
};
const toRow = (name: string, r: Row): AdsRow => ({ name, impressions: n(r.impressions), clicks: n(r.clicks), cost: n(r.spend), conversions: n(r.conversions) });
const byConversions = (a: AdsRow, b: AdsRow) => b.conversions - a.conversions || b.clicks - a.clicks;

export async function buildAdsReport(account: string, month: string): Promise<AdsReport> {
  const problems: string[] = [];
  const prev = prevMonth(month);
  const cur = { ...monthRange(month), accounts: [account] };
  const old = { ...monthRange(prev), accounts: [account] };
  const get = (label: string, q: typeof cur, fields: string[], maxRows = 5000) =>
    windsor("google_ads", { ...q, fields, maxRows }).catch((e) => { problems.push(`${label}: ${(e as Error).message}`); return [] as Row[]; });
  const M = ["impressions", "clicks", "spend", "conversions"];
  const [tCur, tPrev, dCur, dPrev, net, share, dShare, camp, groups, ads, calls, kws] = await Promise.all([
    get("Totals", cur, ["account_name", "currency", ...M, "phone_calls"]),
    get("Previous month", old, [...M, "phone_calls"]),
    get("Daily clicks", cur, ["date", "clicks"]),
    get("Previous daily clicks", old, ["date", "clicks"]),
    get("Networks", cur, ["ad_network_type", ...M]),
    get("Impression share", cur, ["campaign", "search_impression_share", "content_impression_share"]),
    get("Daily impression share", cur, ["date", "search_impression_share", "content_impression_share"]),
    get("Campaigns", cur, ["campaign", ...M]),
    get("Ad groups", cur, ["campaign", "ad_group_name", ...M]),
    get("Ads", cur, ["campaign", "ad_id", "ad_responsive_search_ad_headlines", "ad_responsive_search_ad_descriptions", "ad_expanded_dynamic_search_ad_description",
      "ad_expanded_dynamic_search_ad_description2", "ad_expanded_text_ad_headline_part1", "ad_expanded_text_ad_headline_part2", "ad_final_urls", ...M]),
    get("Phone calls", cur, ["call_view_start_call_date_time", "call_view_call_status", "call_view_caller_area_code", "call_view_call_duration_seconds"]),
    get("Keywords", cur, ["keyword_text", "keyword_match_type", ...M]),
  ]);
  const totals = (rows: Row[]): AdsTotals => ({ impressions: sum(rows, "impressions"), clicks: sum(rows, "clicks"), cost: sum(rows, "spend"), conversions: sum(rows, "conversions"), calls: sum(rows, "phone_calls") });
  const daily = (rows: Row[]) => {
    const m = new Map<string, number>();
    for (const r of rows) if (r.date) m.set(String(r.date).slice(0, 10), (m.get(String(r.date).slice(0, 10)) ?? 0) + n(r.clicks));
    return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([date, clicks]) => ({ date, clicks }));
  };
  // Merge rows that share a name (e.g. the same keyword in two ad groups).
  const merge = <T extends AdsRow>(rows: T[]) => {
    const m = new Map<string, T>();
    for (const r of rows) {
      const e = m.get(r.name);
      if (!e) m.set(r.name, { ...r });
      else { e.impressions += r.impressions; e.clicks += r.clicks; e.cost += r.cost; e.conversions += r.conversions; }
    }
    return [...m.values()];
  };
  const shareNum = (v: unknown) => (v == null || v === "" ? null : Number(v) <= 1 ? Number(v) * 100 : Number(v));

  return {
    account, accountName: String(tCur[0]?.account_name ?? account), currency: String(tCur[0]?.currency ?? ""), month, prev,
    totals: { cur: totals(tCur), prev: totals(tPrev) },
    daily: { cur: daily(dCur), prev: daily(dPrev) },
    networks: merge(net.map((r) => toRow(NETWORK[String(r.ad_network_type)] ?? String(r.ad_network_type ?? "Other"), r))).filter((r) => r.impressions || r.clicks).sort((a, b) => b.clicks - a.clicks),
    impressionShare: share.filter((r) => r.campaign).map((r) => ({ campaign: String(r.campaign), search: shareNum(r.search_impression_share), display: shareNum(r.content_impression_share) }))
      .sort((a, b) => (b.search ?? 0) - (a.search ?? 0)),
    dailyShare: dShare.filter((r) => r.date).map((r) => ({ date: String(r.date).slice(0, 10), search: shareNum(r.search_impression_share), display: shareNum(r.content_impression_share) }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    campaigns: merge(camp.filter((r) => r.campaign).map((r) => toRow(String(r.campaign), r))).filter((r) => r.impressions).sort((a, b) => b.clicks - a.clicks),
    adGroups: groups.filter((r) => r.ad_group_name && n(r.impressions)).map((r) => ({ ...toRow(String(r.ad_group_name), r), campaign: String(r.campaign ?? "") })).sort(byConversions).slice(0, 15),
    ads: ads.filter((r) => n(r.impressions)).map((r) => {
      let headlines = texts(r.ad_responsive_search_ad_headlines);
      if (!headlines.length) headlines = [r.ad_expanded_text_ad_headline_part1, r.ad_expanded_text_ad_headline_part2].filter(Boolean).map(String);
      let descriptions = texts(r.ad_responsive_search_ad_descriptions);
      if (!descriptions.length) descriptions = [r.ad_expanded_dynamic_search_ad_description, r.ad_expanded_dynamic_search_ad_description2].filter(Boolean).map(String);
      return { ...toRow(String(r.ad_id ?? ""), r), campaign: String(r.campaign ?? ""), headlines, descriptions, url: texts(r.ad_final_urls)[0] ?? "" };
    }).sort(byConversions).slice(0, 20),
    calls: calls.filter((r) => r.call_view_start_call_date_time).map((r) => ({
      time: String(r.call_view_start_call_date_time), status: String(r.call_view_call_status ?? ""), areaCode: String(r.call_view_caller_area_code ?? "–"), duration: n(r.call_view_call_duration_seconds),
    })).sort((a, b) => b.time.localeCompare(a.time)).slice(0, 60),
    keywords: merge(kws.filter((r) => r.keyword_text).map((r) => ({ ...toRow(`${r.keyword_text}|${r.keyword_match_type ?? ""}`, r), match: String(r.keyword_match_type ?? "") })))
      .map((r) => ({ ...r, name: r.name.split("|")[0] })).sort(byConversions).slice(0, 60),
    problems,
  };
}

// ---- Website traffic (GA4) ----
// users = GA4 "Total users"; activeUsers = GA4 "Active users" (GA4 divides sessions by active users for "Sessions per user").
export type WebTotals = { sessions: number; newUsers: number; users: number; activeUsers?: number; engaged: number; views: number; conversions: number };
export type WebReport = {
  account: string; accountName: string; month: string; prev: string;
  totals: { cur: WebTotals; prev: WebTotals };
  daily: { cur: { date: string; sessions: number; views: number }[]; prev: { date: string; sessions: number; views: number }[] };
  channels: { name: string; sessions: number }[];
  sources: { name: string; sessions: number; prev: number }[];
  events: { name: string; count: number }[];
  keyEvents: { name: string; count: number }[];
  browsers: { name: string; newUsers: number; users: number; sessions: number; bounce: number; duration: number }[];
  devices: { name: string; sessions: number; prev: number }[];
  landing: { page: string; sessions: number; newUsers: number; bounce: number; duration: number }[];
  problems: string[];
};

export async function buildWebReport(account: string, month: string): Promise<WebReport> {
  const problems: string[] = [];
  const prev = prevMonth(month);
  const cur = { ...monthRange(month), accounts: [account] };
  const old = { ...monthRange(prev), accounts: [account] };
  const [newU, totalU] = await Promise.all([pickField("googleanalytics4", ["newusers", "new_users"]), pickField("googleanalytics4", ["totalusers", "total_users", "active_users"])]);
  const NU = newU ?? "newusers", TU = totalU ?? "active_users";
  const AU = (await pickField("googleanalytics4", ["active_users", "activeusers"])) ?? "active_users";
  const get = (label: string, q: typeof cur, fields: string[], maxRows = 5000) =>
    windsor("googleanalytics4", { ...q, fields, maxRows }).catch((e) => { problems.push(`${label}: ${(e as Error).message}`); return [] as Row[]; });
  const T = ["sessions", NU, TU, ...(AU !== TU ? [AU] : []), "engaged_sessions", "screen_page_views", "conversions"];
  const [tCur, tPrev, dCur, dPrev, ch, srcCur, srcPrev, ev, br, devCur, devPrev, lp, name] = await Promise.all([
    get("Totals", cur, T), get("Previous month", old, T),
    get("Daily sessions", cur, ["date", "sessions", "screen_page_views"]), get("Previous daily sessions", old, ["date", "sessions", "screen_page_views"]),
    get("Channels", cur, ["session_default_channel_group", "sessions"]),
    get("Sources", cur, ["source", "sessions"]), get("Previous sources", old, ["source", "sessions"]),
    get("Events", cur, ["event_name", "event_count", "conversions"]),
    get("Browsers", cur, ["browser", NU, TU, "sessions", "bounce_rate", "average_session_duration"]),
    get("Devices", cur, ["devicecategory", "sessions"]), get("Previous devices", old, ["devicecategory", "sessions"]),
    get("Landing pages", cur, ["landing_page", "sessions", NU, "bounce_rate", "average_session_duration"]),
    get("Account", cur, ["account_name"], 1),
  ]);
  const totals = (rows: Row[]): WebTotals => ({ sessions: sum(rows, "sessions"), newUsers: sum(rows, NU), users: sum(rows, TU), activeUsers: sum(rows, AU), engaged: sum(rows, "engaged_sessions"), views: sum(rows, "screen_page_views"), conversions: sum(rows, "conversions") });
  const daily = (rows: Row[]) => {
    const m = new Map<string, { sessions: number; views: number }>();
    for (const r of rows) {
      if (!r.date) continue;
      const d = String(r.date).slice(0, 10), e = m.get(d) ?? { sessions: 0, views: 0 };
      e.sessions += n(r.sessions); e.views += n(r.screen_page_views); m.set(d, e);
    }
    return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, ...v }));
  };
  const group = (rows: Row[], key: string, f = "sessions") => {
    const m = new Map<string, number>();
    for (const r of rows) { const k = String(r[key] ?? "(not set)"); m.set(k, (m.get(k) ?? 0) + n(r[f])); }
    return m;
  };
  const prevSrc = group(srcPrev, "source"), prevDev = group(devPrev, "devicecategory");
  // Ratios per row (bounce rate, duration) are averaged by sessions when the same name repeats.
  const weighted = (rows: Row[], key: string) => {
    const m = new Map<string, { newUsers: number; users: number; sessions: number; bounceW: number; durW: number }>();
    for (const r of rows) {
      const k = String(r[key] ?? "(not set)"), s = n(r.sessions);
      const e = m.get(k) ?? { newUsers: 0, users: 0, sessions: 0, bounceW: 0, durW: 0 };
      e.newUsers += n(r[NU]); e.users += n(r[TU]); e.sessions += s;
      const b = n(r.bounce_rate); e.bounceW += (b <= 1 ? b * 100 : b) * s; e.durW += n(r.average_session_duration) * s;
      m.set(k, e);
    }
    return [...m].map(([name, e]) => ({ name, newUsers: e.newUsers, users: e.users, sessions: e.sessions, bounce: e.sessions ? e.bounceW / e.sessions : 0, duration: e.sessions ? e.durW / e.sessions : 0 }))
      .sort((a, b) => b.sessions - a.sessions);
  };
  const evTotals = group(ev, "event_name", "event_count"), keyTotals = group(ev, "event_name", "conversions");
  return {
    account, accountName: String(name[0]?.account_name ?? account), month, prev,
    totals: { cur: totals(tCur), prev: totals(tPrev) },
    daily: { cur: daily(dCur), prev: daily(dPrev) },
    channels: [...group(ch, "session_default_channel_group")].map(([name, sessions]) => ({ name, sessions })).sort((a, b) => b.sessions - a.sessions),
    sources: [...group(srcCur, "source")].map(([name, sessions]) => ({ name, sessions, prev: prevSrc.get(name) ?? 0 })).sort((a, b) => b.sessions - a.sessions).slice(0, 5),
    events: [...evTotals].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 20),
    keyEvents: [...keyTotals].filter(([, c]) => c > 0).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    browsers: weighted(br, "browser").slice(0, 5),
    devices: [...group(devCur, "devicecategory")].map(([name, sessions]) => ({ name, sessions, prev: prevDev.get(name) ?? 0 })).sort((a, b) => b.sessions - a.sessions),
    landing: weighted(lp, "landing_page").slice(0, 10).map((x) => ({ page: x.name, sessions: x.sessions, newUsers: x.newUsers, bounce: x.bounce, duration: x.duration })),
    problems,
  };
}

// ---- Search Console ----
export type GscTotals = { clicks: number; impressions: number; position: number | null };
export type GscReport = {
  account: string; month: string; prev: string;
  totals: { cur: GscTotals; prev: GscTotals };
  daily: { cur: { date: string; clicks: number; impressions: number }[]; prev: { date: string; clicks: number; impressions: number }[] };
  queries: { query: string; clicks: number; impressions: number; position: number; prevClicks: number }[];
  pages: { page: string; clicks: number; impressions: number; position: number }[];
  problems: string[];
};

export async function buildGscReport(account: string, month: string): Promise<GscReport> {
  const problems: string[] = [];
  const prev = prevMonth(month);
  const cur = { ...monthRange(month), accounts: [account] };
  const old = { ...monthRange(prev), accounts: [account] };
  const get = (label: string, q: typeof cur, fields: string[], maxRows = 25000) =>
    windsor("searchconsole", { ...q, fields, maxRows }).catch((e) => { problems.push(`${label}: ${(e as Error).message}`); return [] as Row[]; });
  const [dCur, dPrev, qCur, qPrev, pCur] = await Promise.all([
    get("Daily", cur, ["date", "clicks", "impressions", "position"]), get("Previous daily", old, ["date", "clicks", "impressions", "position"]),
    get("Queries", cur, ["query", "clicks", "impressions", "position"]), get("Previous queries", old, ["query", "clicks"]),
    get("Pages", cur, ["page", "clicks", "impressions", "position"]),
  ]);
  const totals = (rows: Row[]): GscTotals => {
    const imp = sum(rows, "impressions");
    return { clicks: sum(rows, "clicks"), impressions: imp, position: imp ? rows.reduce((s, r) => s + n(r.position) * n(r.impressions), 0) / imp : null };
  };
  const daily = (rows: Row[]) => {
    const m = new Map<string, { clicks: number; impressions: number }>();
    for (const r of rows) { const d = String(r.date ?? "").slice(0, 10); if (!d) continue; const e = m.get(d) ?? { clicks: 0, impressions: 0 }; e.clicks += n(r.clicks); e.impressions += n(r.impressions); m.set(d, e); }
    return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, ...v }));
  };
  const agg = (rows: Row[], key: string) => {
    const m = new Map<string, { clicks: number; impressions: number; posW: number }>();
    for (const r of rows) { const k = String(r[key] ?? ""); if (!k) continue; const e = m.get(k) ?? { clicks: 0, impressions: 0, posW: 0 }; e.clicks += n(r.clicks); e.impressions += n(r.impressions); e.posW += n(r.position) * n(r.impressions); m.set(k, e); }
    return [...m].map(([k, e]) => ({ k, clicks: e.clicks, impressions: e.impressions, position: e.impressions ? e.posW / e.impressions : 0 }));
  };
  const prevQ = new Map<string, number>();
  for (const r of qPrev) prevQ.set(String(r.query), (prevQ.get(String(r.query)) ?? 0) + n(r.clicks));
  return {
    account, month, prev,
    totals: { cur: totals(dCur), prev: totals(dPrev) },
    daily: { cur: daily(dCur), prev: daily(dPrev) },
    queries: agg(qCur, "query").sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 30)
      .map((x) => ({ query: x.k, clicks: x.clicks, impressions: x.impressions, position: x.position, prevClicks: prevQ.get(x.k) ?? 0 })),
    pages: agg(pCur, "page").sort((a, b) => b.clicks - a.clicks).slice(0, 15).map((x) => ({ page: x.k, clicks: x.clicks, impressions: x.impressions, position: x.position })),
    problems,
  };
}

// ---- Settings, accounts, saved reports ----
export async function loadSettings(): Promise<{ settings: Map<string, ReportSettings>; ready: boolean }> {
  const { data, error } = await db().from("report_settings").select("*");
  if (error) return { settings: new Map(), ready: false };
  return { settings: new Map((data ?? []).map((s) => [s.client_id, s as ReportSettings])), ready: true };
}

export async function saveSettings(s: ReportSettings) {
  let { error } = await db().from("report_settings").upsert({ ...s, updated_at: new Date().toISOString() }, { onConflict: "client_id" });
  // Migration 0027 not run yet: save the rest, and say what to do if Lead analysis was switched on.
  if (error && /include_leads|leads_account/.test(error.message)) {
    const { include_leads, leads_account, ...rest } = s;
    ({ error } = await db().from("report_settings").upsert({ ...rest, updated_at: new Date().toISOString() }, { onConflict: "client_id" }));
    if (!error && (include_leads || leads_account)) throw new Error("Run supabase/migrations/0027_lead_analysis.sql in the Supabase SQL editor to use Lead analysis. Your other settings were saved.");
  }
  if (error) throw new Error(error.message);
}

export async function adsAccounts(): Promise<WindsorAccount[]> {
  const rows = await windsor("google_ads", { fields: ["account_id", "account_name", "clicks"], preset: "last_30d", maxRows: 5000 });
  const m = new Map<string, WindsorAccount>();
  for (const r of rows) {
    const id = String(r.account_id ?? ""); if (!id) continue;
    const a = m.get(id) ?? { id, name: String(r.account_name ?? id), volume: 0 };
    a.volume += n(r.clicks); m.set(id, a);
  }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// Accounts of any connector (empty when none is connected in Windsor.ai).
async function simpleAccounts(connector: string, nameField = "account_name"): Promise<WindsorAccount[]> {
  const rows = await windsor(connector, { fields: ["account_id", nameField], preset: "last_30d", maxRows: 5000 }).catch(() => [] as Row[]);
  const m = new Map<string, WindsorAccount>();
  for (const r of rows) { const id = String(r.account_id ?? ""); if (id && !m.has(id)) m.set(id, { id, name: String(r[nameField] ?? id), volume: 0 }); }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export type AccountLists = {
  ads: WindsorAccount[]; ga4: WindsorAccount[]; gsc: WindsorAccount[]; gmb: WindsorAccount[]; meta: WindsorAccount[]; error: string | null;
  // The agency's own Google Business Profile sign-in (GMB straight from Google).
  gbp: { logins: { id: string; email: string | null }[]; error: string | null };
  // GoHighLevel sub-accounts and monday.com boards (Lead analysis).
  leads: WindsorAccount[]; leadsError: string | null;
};
export async function accountLists(windsorOn = true): Promise<AccountLists> {
  const none = Promise.resolve([] as WindsorAccount[]);
  const [ads, ga4, gsc, gmb, meta, gbpLoc, gbpInfo] = await Promise.allSettled([
    windsorOn ? adsAccounts() : none, windsorOn ? windsorAccounts("googleanalytics4") : none, windsorOn ? windsorAccounts("searchconsole") : none,
    windsorOn ? simpleAccounts("google_my_business") : none, windsorOn ? simpleAccounts("facebook") : none,
    agencyGbpLocations(), agencyGbpInfo(),
  ]);
  const leadRes = await leadOptions().catch((e) => ({ list: [], errors: [String((e as Error)?.message ?? e)] }));
  const err = [ads, ga4, gsc].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
  const v = <T,>(r: PromiseSettledResult<T[]>) => (r.status === "fulfilled" ? r.value : []);
  const info = gbpInfo.status === "fulfilled" ? gbpInfo.value : [];
  const gbpRes = gbpLoc.status === "fulfilled" ? gbpLoc.value : { list: [], errors: [String((gbpLoc.reason as Error)?.message ?? gbpLoc.reason)] };
  return {
    ads: v(ads), ga4: v(ga4), gsc: v(gsc), meta: v(meta),
    // Locations from the Google sign-in first, then any connected in Windsor.ai.
    gmb: [...gbpRes.list, ...v(gmb)],
    error: !windsorOn ? "WINDSOR_API_KEY is not set." : err ? String((err.reason as Error)?.message ?? err.reason) : null,
    gbp: { logins: info, error: gbpRes.errors.length ? gbpRes.errors.join(" · ") : null },
    leads: leadRes.list.map((x) => ({ ...x, volume: 0 })), leadsError: leadRes.errors.length ? leadRes.errors.join(" · ") : null,
  };
}

// Best guess of each Windsor account for a client: website for GA4 / Search Console, name for Ads.
export function guessAccounts(client: { name: string; website: string | null }, lists: AccountLists) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const site = client.website ? hostOf(client.website) : "";
  const key = norm(client.name), root = norm(site.split(".")[0] ?? "");
  const byName = (l: WindsorAccount[]) => l.find((a) => { const x = norm(a.name); return (key && (x.includes(key) || key.includes(x))) || (root && x.includes(root)); })?.id ?? null;
  return {
    ads: byName(lists.ads), gmb: byName(lists.gmb), meta: byName(lists.meta),
    // GoHighLevel sub-accounts carry the client's name; monday boards often do too.
    leads: byName(lists.leads.map((a) => ({ ...a, name: a.name.replace(/^(GoHighLevel|monday\.com) · /, "") }))),
    ga4: site ? matchAccount(lists.ga4, site)?.id ?? null : null,
    gsc: site ? matchAccount(lists.gsc, site)?.id ?? null : null,
  };
}

export type SavedReport = { id: string; client_id: string; month: string; kind: ReportKind; created_at: string };
export async function listReports(): Promise<SavedReport[]> {
  const { data } = await db().from("monthly_reports").select("id, client_id, month, kind, created_at").order("month", { ascending: false }).limit(1000);
  return (data ?? []) as SavedReport[];
}

// Every section made for a client's month (only the sections still switched on).
export async function loadMonth(clientId: string, month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("Unknown month.");
  const [{ data: client }, { data: rows }, { data: settings }] = await Promise.all([
    db().from("agency_clients").select("name").eq("id", clientId).single(),
    db().from("monthly_reports").select("kind, data").eq("client_id", clientId).eq("month", month),
    db().from("report_settings").select("*").eq("client_id", clientId).maybeSingle(),
  ]);
  if (!client) throw new Error("Client not found.");
  const sections = (rows ?? []).filter((r) => !settings || (settings as Record<string, unknown>)[`include_${r.kind}`] !== false) as { kind: ReportKind; data: unknown }[];
  if (!sections.length) throw new Error("No report has been made for this month yet.");
  return { client: client.name as string, sections, edits: await loadEdits(clientId, month) };
}

// ---- Edits made before sending (hidden pages, notes, rewritten text, extra pages) ----
export async function loadEdits(clientId: string, month: string): Promise<ReportEdits | null> {
  const { data, error } = await db().from("monthly_report_edits").select("edits").eq("client_id", clientId).eq("month", month).maybeSingle();
  if (error || !data) return null; // none yet, or migration 0026 not run
  return cleanEdits(data.edits);
}

export async function saveEdits(clientId: string, month: string, edits: ReportEdits | null, by: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("Unknown month.");
  const q = edits
    ? db().from("monthly_report_edits").upsert({ client_id: clientId, month, edits: cleanEdits(edits), updated_by: by, updated_at: new Date().toISOString() })
    : db().from("monthly_report_edits").delete().eq("client_id", clientId).eq("month", month);
  const { error } = await q;
  if (error) throw new Error(/monthly_report_edits/.test(error.message) ? "Run supabase/migrations/0026_monthly_report_edits.sql in the Supabase SQL editor to edit reports." : error.message);
}

// After a section is made again, rewritten text for it no longer matches: drop it.
async function dropTextEdits(clientId: string, month: string, kind: ReportKind) {
  if (kind !== "recs" && kind !== "ai") return;
  const e = await loadEdits(clientId, month);
  if (!e || (kind === "recs" ? !e.recs : !e.aiInsights)) return;
  if (kind === "recs") delete e.recs; else delete e.aiInsights;
  await db().from("monthly_report_edits").update({ edits: e, updated_at: new Date().toISOString() }).eq("client_id", clientId).eq("month", month);
}

export async function getReport(id: string) {
  const { data, error } = await db().from("monthly_reports").select("*, agency_clients(name, website)").eq("id", id).single();
  if (error) throw new Error("Report not found.");
  return data as { id: string; month: string; kind: ReportKind; data: any; created_at: string; agency_clients: { name: string; website: string | null } };
}

// Builds and saves the client's reports for a month (only the sections turned on). Observations &
// Recommendations is written last, from the other sections of the same month.
export async function generateReports(s: ReportSettings, month: string, only?: ReportKind[]) {
  const { data: client } = await db().from("agency_clients").select("name, website").eq("id", s.client_id).single();
  const site = client?.website ? hostOf(client.website) : null;
  const need: Record<ReportKind, string | null> = {
    gmb: s.gmb_account, gsc: s.gsc_account, web: s.ga4_account, ads: s.ads_account, meta: s.meta_account, leads: s.leads_account ?? null,
    ranks: site, ai: site, recs: "ok",
  };
  const builders: Record<Exclude<ReportKind, "recs">, (acc: string) => Promise<unknown>> = {
    gmb: (a) => buildGmbReport(a, month, site), gsc: (a) => buildGscReport(a, month), web: (a) => buildWebReport(a, month),
    ads: (a) => buildAdsReport(a, month), meta: (a) => buildMetaReport(a, month), leads: (a) => buildLeadsReport(a, month, prevMonth(month)), ranks: (d) => buildRanksReport(d, month), ai: (d) => buildAiReport(d, month),
  };
  const on = KINDS.filter((k) => s[`include_${k}`] && (!only || only.includes(k)));
  const missing = on.filter((k) => !need[k]).map((k) => (k === "ranks" || k === "ai" ? `${KIND_LABEL[k]} (add the client's website)` : KIND_LABEL[k]));
  const save = async (kind: ReportKind, data: unknown) => {
    const { error } = await db().from("monthly_reports").upsert({ client_id: s.client_id, month, kind, data, created_at: new Date().toISOString() }, { onConflict: "client_id,month,kind" });
    if (error) throw new Error(error.message);
    await dropTextEdits(s.client_id, month, kind).catch(() => null);
  };
  const results = await Promise.all(on.filter((k) => k !== "recs" && need[k]).map(async (kind) => {
    try { await save(kind, await builders[kind as Exclude<ReportKind, "recs">](need[kind]!)); return { kind, ok: true as const }; }
    catch (e) { return { kind, ok: false as const, error: (e as Error).message }; }
  }));
  if (on.includes("recs")) {
    try {
      const { data: rows } = await db().from("monthly_reports").select("kind, data").eq("client_id", s.client_id).eq("month", month).neq("kind", "recs");
      await save("recs", await buildRecsReport(client?.name ?? "Client", month, rows ?? []));
      results.push({ kind: "recs", ok: true });
    } catch (e) { results.push({ kind: "recs", ok: false, error: (e as Error).message } as never); }
  }
  return { results, missing };
}

// ---- Google Business Profile (Windsor.ai google_my_business + RyzeIQ's saved Google reviews) ----
export type GmbTotals = { searchViews: number; mapsViews: number; calls: number; website: number; directions: number; messages: number; bookings: number };
export type GmbReport = {
  account: string; month: string; prev: string;
  totals: { cur: GmbTotals; prev: GmbTotals };
  daily: { cur: { date: string; views: number }[]; prev: { date: string; views: number }[] };
  views: { label: string; value: number }[];
  reviews: { count: number; average: number | null; replied: number; total: number; overall: number | null; latest: { author: string; rating: number; text: string; date: string }[] } | null;
  problems: string[];
};
const GMB_METRICS = {
  dm: ["business_impressions_desktop_maps"], ds: ["business_impressions_desktop_search"], mm: ["business_impressions_mobile_maps"], ms: ["business_impressions_mobile_search"],
  calls: ["call_clicks"], website: ["website_clicks"], directions: ["business_direction_requests"], messages: ["business_conversations"], bookings: ["business_bookings"],
};

export async function buildGmbReport(account: string, month: string, site: string | null): Promise<GmbReport> {
  const problems: string[] = [];
  const prev = prevMonth(month);
  // Straight from Google (agency sign-in) or from Windsor.ai; both give the same daily rows.
  const google = account.startsWith(GBP_PREFIX);
  const f: Record<string, string> = {};
  for (const [k, c] of Object.entries(GMB_METRICS)) f[k] = google ? c[0] : (await pickField("google_my_business", c)) ?? c[0];
  const fields = Object.values(f);
  const get = (label: string, m: string, extra: string[] = []) =>
    (google ? gbpDailyRows(account, monthRange(m)) : windsor("google_my_business", { ...monthRange(m), accounts: [account], fields: [...extra, ...fields], maxRows: 5000 }))
      .catch((e) => { problems.push(`${label}: ${(e as Error).message}`); return [] as Row[]; });
  const [cur, old] = await Promise.all([get("This month", month, ["date"]), get("Previous month", prev, ["date"])]);
  const totals = (rows: Row[]): GmbTotals => ({
    searchViews: sum(rows, f.ds) + sum(rows, f.ms), mapsViews: sum(rows, f.dm) + sum(rows, f.mm),
    calls: sum(rows, f.calls), website: sum(rows, f.website), directions: sum(rows, f.directions), messages: sum(rows, f.messages), bookings: sum(rows, f.bookings),
  });
  const daily = (rows: Row[]) => {
    const m = new Map<string, number>();
    for (const r of rows) { const d = String(r.date ?? "").slice(0, 10); if (d) m.set(d, (m.get(d) ?? 0) + n(r[f.dm]) + n(r[f.ds]) + n(r[f.mm]) + n(r[f.ms])); }
    return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([date, views]) => ({ date, views }));
  };
  // Google reviews already collected by RyzeIQ (Review management) for this website.
  let reviews: GmbReport["reviews"] = null;
  const brand = site ? await findBrand(site).catch(() => null) : null;
  if (brand) {
    const { range } = { range: monthRange(month) };
    const { data } = await db().from("reviews").select("author, rating, text, published_at, owner_reply").eq("brand_id", brand.id);
    const all = data ?? [];
    const inMonth = all.filter((r) => r.published_at && r.published_at.slice(0, 10) >= range.from && r.published_at.slice(0, 10) <= range.to);
    const avg = (l: typeof all) => (l.length ? l.reduce((s2, r) => s2 + (r.rating ?? 0), 0) / l.length : null);
    if (all.length) reviews = {
      count: inMonth.length, average: avg(inMonth), replied: inMonth.filter((r) => r.owner_reply).length, total: all.length, overall: avg(all),
      latest: inMonth.slice(0, 8).map((r) => ({ author: r.author ?? "", rating: r.rating ?? 0, text: (r.text ?? "").slice(0, 300), date: r.published_at!.slice(0, 10) })),
    };
  }
  // No reviews saved in Review management: read them from Google.
  if (!reviews && google) reviews = await gbpReviews(account, monthRange(month)).catch((e) => { problems.push(`Reviews: ${(e as Error).message}`); return null; });
  const c = totals(cur);
  return {
    account, month, prev, totals: { cur: c, prev: totals(old) }, daily: { cur: daily(cur), prev: daily(old) },
    views: [
      { label: "Google Search – mobile", value: sum(cur, f.ms) }, { label: "Google Search – desktop", value: sum(cur, f.ds) },
      { label: "Google Maps – mobile", value: sum(cur, f.mm) }, { label: "Google Maps – desktop", value: sum(cur, f.dm) },
    ],
    reviews, problems,
  };
}

// ---- Meta Ads (Windsor.ai facebook) ----
export type MetaTotals = { impressions: number; reach: number; clicks: number; cost: number; leads: number };
export type MetaReport = {
  account: string; accountName: string; currency: string; month: string; prev: string;
  totals: { cur: MetaTotals; prev: MetaTotals };
  daily: { cur: { date: string; clicks: number }[]; prev: { date: string; clicks: number }[] };
  campaigns: { name: string; impressions: number; reach: number; clicks: number; cost: number; leads: number }[];
  ads: { name: string; campaign: string; impressions: number; clicks: number; cost: number; leads: number }[];
  problems: string[];
};

export async function buildMetaReport(account: string, month: string): Promise<MetaReport> {
  const problems: string[] = [];
  const prev = prevMonth(month);
  const [campF, leadF, clickF] = await Promise.all([
    pickField("facebook", ["campaign", "campaign_name"]), pickField("facebook", ["actions_lead", "leads", "actions_onsite_conversion_lead_grouped"]), pickField("facebook", ["clicks", "link_clicks"]),
  ]);
  const C = campF ?? "campaign", L = leadF ?? "actions_lead", K = clickF ?? "clicks";
  const get = (label: string, m: string, fields: string[]) =>
    windsor("facebook", { ...monthRange(m), accounts: [account], fields, maxRows: 5000 }).catch((e) => { problems.push(`${label}: ${(e as Error).message}`); return [] as Row[]; });
  const M = ["impressions", "reach", K, "spend"];
  const [tCur, tPrev, leadCur, leadPrev, dCur, dPrev, camp, ads] = await Promise.all([
    get("Totals", month, ["account_name", "account_currency", ...M]), get("Previous month", prev, M),
    get("Leads", month, [L]), get("Previous leads", prev, [L]),
    get("Daily clicks", month, ["date", K]), get("Previous daily clicks", prev, ["date", K]),
    get("Campaigns", month, [C, ...M, L]), get("Ads", month, [C, "ad_name", "impressions", K, "spend", L]),
  ]);
  const totals = (rows: Row[], leads: Row[]): MetaTotals => ({ impressions: sum(rows, "impressions"), reach: sum(rows, "reach"), clicks: sum(rows, K), cost: sum(rows, "spend"), leads: sum(leads, L) });
  const daily = (rows: Row[]) => {
    const m = new Map<string, number>();
    for (const r of rows) { const d = String(r.date ?? "").slice(0, 10); if (d) m.set(d, (m.get(d) ?? 0) + n(r[K])); }
    return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([date, clicks]) => ({ date, clicks }));
  };
  return {
    account, accountName: String(tCur[0]?.account_name ?? account), currency: String(tCur[0]?.account_currency ?? ""), month, prev,
    totals: { cur: totals(tCur, leadCur), prev: totals(tPrev, leadPrev) },
    daily: { cur: daily(dCur), prev: daily(dPrev) },
    campaigns: camp.filter((r) => r[C]).map((r) => ({ name: String(r[C]), impressions: n(r.impressions), reach: n(r.reach), clicks: n(r[K]), cost: n(r.spend), leads: n(r[L]) }))
      .sort((a, b) => b.cost - a.cost),
    ads: ads.filter((r) => r.ad_name).map((r) => ({ name: String(r.ad_name), campaign: String(r[C] ?? ""), impressions: n(r.impressions), clicks: n(r[K]), cost: n(r.spend), leads: n(r[L]) }))
      .sort((a, b) => b.leads - a.leads || b.clicks - a.clicks).slice(0, 15),
    problems,
  };
}

// ---- Keyword Rank Report (Keyword.com tracking, ranks at report time and change over the month) ----
export type RanksReport = {
  domain: string; month: string; checked: string | null; volumeSource: string | null;
  summary: { tracked: number; top3: number; top10: number; top100: number; up: number; down: number; aiCited: number };
  rows: { keyword: string; location: string; rank: number | null; change: number | null; best: number | null; volume: number | null; url: string | null; ai: string }[];
};

export async function buildRanksReport(domain: string, month: string): Promise<RanksReport> {
  if (!hasKeywordCom()) throw new Error("Keyword rank tracking needs KEYWORDCOM_API_TOKEN.");
  const r = await loadRankReport(domain);
  if (!r.rows.length) throw new Error(`No keywords are tracked for ${domain} in Keyword.com.`);
  const rows = r.rows.map((x) => ({ keyword: x.keyword, location: x.location.replace(/[\u{1F1E6}-\u{1F1FF}]/gu, "").trim(), rank: x.rank, change: x.change.month, best: x.best, volume: x.volume, url: x.url, ai: x.aiOverview }))
    .sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));
  return {
    domain, month, checked: r.checked, volumeSource: r.metricsSource,
    summary: {
      tracked: rows.length, top3: rows.filter((x) => x.rank && x.rank <= 3).length, top10: rows.filter((x) => x.rank && x.rank <= 10).length,
      top100: rows.filter((x) => x.rank).length, up: rows.filter((x) => (x.change ?? 0) > 0).length, down: rows.filter((x) => (x.change ?? 0) < 0).length,
      aiCited: rows.filter((x) => x.ai === "cited").length,
    },
    rows,
  };
}

// ---- AI Insights (RyzeIQ's AI search visibility: ChatGPT, Gemini, Perplexity, AI Overview) ----
export type AiReport = {
  domain: string; month: string; checkedAt: string; score: number | null; band: string; note: string;
  metrics: { mentions: [number, number | null]; citations: [number, number | null]; pages: [number, number | null] };
  engines: { name: string; share: number; mentions: number }[];
  strong: { topic: string; visibility: number }[];
  gaps: { topic: string; competitors: string[] }[];
  sources: { domain: string; answers: number }[];
  insights: { title: string; body: string }[];
};

export async function buildAiReport(domain: string, month: string): Promise<AiReport> {
  const brand = await findBrand(domain);
  if (!brand) throw new Error(`${domain} hasn't been analysed for AI visibility yet (run a check in AI Analysis first).`);
  const o: any = await loadOverview({ domain, country: "all", platform: "all" });
  if (o.state !== "ok") throw new Error(`No completed AI visibility check for ${domain} yet.`);
  return {
    domain, month, checkedAt: o.run.label, score: o.score, band: o.band, note: o.scoreNote,
    metrics: {
      mentions: [o.metrics.mentions.value, o.metrics.mentions.prev], citations: [o.metrics.citations.value, o.metrics.citations.prev], pages: [o.metrics.citedPages.value, o.metrics.citedPages.prev],
    },
    engines: (o.distribution ?? []).filter((d: any) => d.available).map((d: any) => ({ name: d.label, share: d.mentionShare, mentions: d.mentions })),
    strong: (o.performingTopics ?? []).slice(0, 8).map((t: any) => ({ topic: t.name, visibility: t.visibility })),
    gaps: (o.topicOpportunities ?? []).slice(0, 8).map((t: any) => ({ topic: t.name, competitors: t.topBrands ?? [] })),
    sources: (o.citedSources ?? []).slice(0, 10).map((x: any) => ({ domain: x.domain, answers: x.answers })),
    insights: (o.insights ?? []).map((i: any) => ({ title: i.title, body: i.body })),
  };
}

// ---- Observations & Recommendations (written from the month's other sections) ----
export type RecsReport = {
  month: string; summary: string;
  wins: string[];
  observations: { area: string; text: string }[];
  recommendations: { title: string; why: string; action: string; priority: "high" | "medium" | "low"; area: string }[];
  nextMonth: string[];
};

const RECS_SCHEMA = {
  type: "object", additionalProperties: false, required: ["summary", "wins", "observations", "recommendations", "nextMonth"],
  properties: {
    summary: { type: "string" },
    wins: { type: "array", items: { type: "string" } },
    observations: { type: "array", items: { type: "object", additionalProperties: false, required: ["area", "text"], properties: { area: { type: "string" }, text: { type: "string" } } } },
    recommendations: { type: "array", items: { type: "object", additionalProperties: false, required: ["title", "why", "action", "priority", "area"],
      properties: { title: { type: "string" }, why: { type: "string" }, action: { type: "string" }, priority: { type: "string", enum: ["high", "medium", "low"] }, area: { type: "string" } } } },
    nextMonth: { type: "array", items: { type: "string" } },
  },
};

// Only the numbers that matter, so the prompt stays small.
export function reportDigest(kind: string, d: any) {
  const pick = (o: any, keys: string[]) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
  switch (kind) {
    case "ads": return { totals: d.totals, currency: d.currency, campaigns: d.campaigns?.slice(0, 8), topKeywords: d.keywords?.slice(0, 15), impressionShare: d.impressionShare };
    case "web": return { totals: d.totals, channels: d.channels, keyEvents: d.keyEvents, devices: d.devices, landing: d.landing?.slice(0, 8) };
    case "gsc": return { totals: d.totals, queries: d.queries?.slice(0, 15), pages: d.pages?.slice(0, 8) };
    case "gmb": return pick(d, ["totals", "reviews"]);
    case "meta": return { totals: d.totals, currency: d.currency, campaigns: d.campaigns?.slice(0, 8) };
    case "leads": return { totals: d.totals, sources: d.sources?.slice(0, 10), stages: d.stages?.slice(0, 10) };
    case "ranks": return { summary: d.summary, keywords: d.rows?.slice(0, 30) };
    case "ai": return pick(d, ["score", "band", "metrics", "engines", "gaps", "strong"]);
    default: return d;
  }
}

export async function buildRecsReport(client: string, month: string, rows: { kind: string; data: any }[]): Promise<RecsReport> {
  if (!hasClaude()) throw new Error("Observations & Recommendations needs ANTHROPIC_API_KEY.");
  if (!rows.length) throw new Error("Turn on at least one data section: the recommendations are written from it.");
  const system = `You are a senior digital marketing account manager writing the "Observations & Recommendations" page of ${client}'s monthly report for ${monthName(month)}.
You get this month's data per channel (with last month for comparison where present). Use only this data; never invent numbers. Quote real figures and % changes.
- summary: 3-4 sentences for the client: how the month went overall across channels.
- wins: 2-5 clear positives backed by numbers.
- observations: 4-8 notable findings (drops, shifts, opportunities, risks), each with its area (e.g. Google Ads, Website, Search Console, Google Business Profile, Meta Ads, Keyword Rankings, AI Visibility).
- recommendations: 4-7 concrete actions for next month, most valuable first, each with why (from the data), the action, a priority and its area.
- nextMonth: 3-5 short focus points.
Plain, client-friendly British English. No markdown.`;
  const input = JSON.stringify({ client, month: monthName(month), previousMonth: monthName(prevMonth(month)), data: Object.fromEntries(rows.map((r) => [r.kind, reportDigest(r.kind, r.data)])) });
  const { data } = await claudeJson<Omit<RecsReport, "month">>({ system, input, schema: RECS_SCHEMA, effort: "medium", maxTokens: 6000 });
  return { month, ...data };
}
