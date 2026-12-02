import { db } from "./supabase";
import { hostOf, matchAccount, pickField, windsor, windsorAccounts, type WindsorAccount } from "./windsor";

// Monthly client reports, built from Windsor.ai: Google Ads, website traffic (GA4) and Search
// Console for one calendar month, compared with the month before. The data is saved in
// monthly_reports (migration 0019); lib/pdf/monthly.tsx draws the PDF from it.

export type ReportKind = "ads" | "web" | "gsc";
export const KIND_LABEL: Record<ReportKind, string> = { ads: "Google Ads", web: "Website traffic", gsc: "Search Console" };
export type ReportSettings = {
  client_id: string; include_ads: boolean; include_web: boolean; include_gsc: boolean;
  ads_account: string | null; ga4_account: string | null; gsc_account: string | null; auto: boolean;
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
export type WebTotals = { sessions: number; newUsers: number; users: number; engaged: number; views: number; conversions: number };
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
  const get = (label: string, q: typeof cur, fields: string[], maxRows = 5000) =>
    windsor("googleanalytics4", { ...q, fields, maxRows }).catch((e) => { problems.push(`${label}: ${(e as Error).message}`); return [] as Row[]; });
  const T = ["sessions", NU, TU, "engaged_sessions", "screen_page_views", "conversions"];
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
  const totals = (rows: Row[]): WebTotals => ({ sessions: sum(rows, "sessions"), newUsers: sum(rows, NU), users: sum(rows, TU), engaged: sum(rows, "engaged_sessions"), views: sum(rows, "screen_page_views"), conversions: sum(rows, "conversions") });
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
  const { error } = await db().from("report_settings").upsert({ ...s, updated_at: new Date().toISOString() }, { onConflict: "client_id" });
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

export type AccountLists = { ads: WindsorAccount[]; ga4: WindsorAccount[]; gsc: WindsorAccount[]; error: string | null };
export async function accountLists(): Promise<AccountLists> {
  const [ads, ga4, gsc] = await Promise.allSettled([adsAccounts(), windsorAccounts("googleanalytics4"), windsorAccounts("searchconsole")]);
  const err = [ads, ga4, gsc].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
  return {
    ads: ads.status === "fulfilled" ? ads.value : [], ga4: ga4.status === "fulfilled" ? ga4.value : [], gsc: gsc.status === "fulfilled" ? gsc.value : [],
    error: err ? String((err.reason as Error)?.message ?? err.reason) : null,
  };
}

// Best guess of each Windsor account for a client: website for GA4 / Search Console, name for Ads.
export function guessAccounts(client: { name: string; website: string | null }, lists: AccountLists) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const site = client.website ? hostOf(client.website) : "";
  const key = norm(client.name), root = norm(site.split(".")[0] ?? "");
  const ads = lists.ads.find((a) => { const x = norm(a.name); return (key && (x.includes(key) || key.includes(x))) || (root && x.includes(root)); });
  return {
    ads: ads?.id ?? null,
    ga4: site ? matchAccount(lists.ga4, site)?.id ?? null : null,
    gsc: site ? matchAccount(lists.gsc, site)?.id ?? null : null,
  };
}

export type SavedReport = { id: string; client_id: string; month: string; kind: ReportKind; created_at: string };
export async function listReports(): Promise<SavedReport[]> {
  const { data } = await db().from("monthly_reports").select("id, client_id, month, kind, created_at").order("month", { ascending: false }).limit(1000);
  return (data ?? []) as SavedReport[];
}

export async function getReport(id: string) {
  const { data, error } = await db().from("monthly_reports").select("*, agency_clients(name, website)").eq("id", id).single();
  if (error) throw new Error("Report not found.");
  return data as { id: string; month: string; kind: ReportKind; data: any; created_at: string; agency_clients: { name: string; website: string | null } };
}

// Builds and saves the client's reports for a month (only the sources turned on).
export async function generateReports(s: ReportSettings, month: string, only?: ReportKind[]) {
  const jobs: [ReportKind, string | null, (a: string, m: string) => Promise<unknown>][] = [
    ["ads", s.include_ads ? s.ads_account : null, buildAdsReport],
    ["web", s.include_web ? s.ga4_account : null, buildWebReport],
    ["gsc", s.include_gsc ? s.gsc_account : null, buildGscReport],
  ];
  const wanted = jobs.filter(([k, acc]) => acc && (!only || only.includes(k)));
  const missing = jobs.filter(([k, acc]) => (s[`include_${k}` as const]) && !acc).map(([k]) => KIND_LABEL[k]);
  const results = await Promise.all(wanted.map(async ([kind, acc, build]) => {
    try {
      const data = await build(acc!, month);
      const { error } = await db().from("monthly_reports").upsert({ client_id: s.client_id, month, kind, data, created_at: new Date().toISOString() }, { onConflict: "client_id,month,kind" });
      if (error) throw new Error(error.message);
      return { kind, ok: true as const };
    } catch (e) {
      return { kind, ok: false as const, error: (e as Error).message };
    }
  }));
  return { results, missing };
}
