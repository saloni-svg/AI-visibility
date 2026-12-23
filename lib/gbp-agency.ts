import { db } from "./supabase";
import { tokenRequest } from "./google-business";

// Monthly reports › GMB straight from Google (no Windsor.ai needed): one or more Google accounts
// that own or manage the clients' Business Profiles (table google_business_logins, migration 0025;
// before it's run, the single sign-in of migration 0024 is still read). Every location they can see
// is listed; the monthly numbers come from the Business Profile Performance API and the reviews
// from the Business Profile API, using whichever connected account can see the location.
// Google Cloud: enable "Business Profile Performance API" as well as the APIs Review management
// already uses (My Business Account Management, Business Information, Google My Business).

export const GBP_PREFIX = "gbp:"; // gmb_account values from Google: "gbp:accounts/1/locations/2"
const SCOPE = "https://www.googleapis.com/auth/business.manage";
const SETUP = "Run supabase/migrations/0025_google_business_logins.sql in the Supabase SQL editor first.";

type Login = { id: string; google_email: string | null; refresh_token: string; access_token: string | null; expires_at: string | null; legacy?: boolean; for_leads?: boolean };
// "reports": the sign-ins Monthly reports uses; "all": also those connected only for Lead intelligence (migration 0031).
export type LoginScope = "reports" | "all";

async function logins(scope: LoginScope = "all"): Promise<Login[]> {
  const { data, error } = await db().from("google_business_logins").select("*").order("created_at");
  if (!error) return ((data ?? []) as Login[]).filter((l) => scope === "all" || !l.for_leads);
  // Migration 0025 not run yet: the one sign-in saved by migration 0024.
  const old = await db().from("google_business_agency").select("*").eq("id", 1).maybeSingle();
  return old.data ? [{ ...(old.data as Login), id: "legacy", legacy: true }] : [];
}

export async function agencyGbpInfo(scope: LoginScope = "reports"): Promise<{ id: string; email: string | null; forLeads: boolean }[]> {
  return (await logins(scope).catch(() => [] as Login[])).map((l) => ({ id: l.id, email: l.google_email, forLeads: !!l.for_leads }));
}

export async function saveAgencyGbpLogin(code: string, redirect: string, forLeads = false) {
  const t = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: redirect });
  if (!String(t.scope ?? "").split(" ").includes(SCOPE)) {
    throw new Error("Google didn't grant access to your Business Profiles. Click Connect again and tick \"See, edit, create and delete your Google business listings\".");
  }
  if (!t.refresh_token) throw new Error("Google didn't return a refresh token. Remove the app's access at myaccount.google.com/connections and connect again.");
  let email: string | null = null;
  try { email = JSON.parse(Buffer.from(t.id_token!.split(".")[1], "base64url").toString()).email ?? null; } catch { /* no id token */ }
  const row = { google_email: email, refresh_token: t.refresh_token, access_token: t.access_token, expires_at: new Date(Date.now() + (t.expires_in - 60) * 1000).toISOString() };
  // The same Google account again: replace its sign-in. Connected from Lead intelligence: only for
  // Lead intelligence, unless Monthly reports already uses it (or connects it later).
  const { data: had } = email ? await db().from("google_business_logins").select("for_leads").eq("google_email", email).maybeSingle() : { data: null };
  const flag = had ? (forLeads ? {} : { for_leads: false }) : forLeads ? { for_leads: true } : {};
  let { error } = await db().from("google_business_logins").upsert({ ...row, ...flag }, { onConflict: "google_email" });
  if (error && /for_leads/.test(error.message)) {
    if (forLeads) throw new Error("Run supabase/migrations/0031_gbp_logins_for_leads.sql in the Supabase SQL editor first.");
    ({ error } = await db().from("google_business_logins").upsert(row, { onConflict: "google_email" }));
  }
  if (error) throw new Error(/google_business_logins/.test(error.message) ? SETUP : error.message);
  located.clear();
  placesCache = null;
}

export async function disconnectAgencyGbp(id: string) {
  const l = (await logins()).find((x) => x.id === id);
  if (!l) return;
  await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(l.refresh_token)}`, { method: "POST" }).catch(() => null);
  if (l.legacy) await db().from("google_business_agency").delete().eq("id", 1);
  else await db().from("google_business_logins").delete().eq("id", id);
  located.clear();
  placesCache = null;
}

async function token(l: Login): Promise<string> {
  if (l.access_token && l.expires_at && new Date(l.expires_at).getTime() > Date.now()) return l.access_token;
  const t = await tokenRequest({ refresh_token: l.refresh_token, grant_type: "refresh_token" }).catch((e) => {
    throw new Error(`${(e as Error).message}. Connect ${l.google_email ?? "this Google account"} again (Monthly reports › GMB, or Lead intelligence › Lead sources).`);
  });
  const patch = { access_token: t.access_token, expires_at: new Date(Date.now() + (t.expires_in - 60) * 1000).toISOString() };
  if (l.legacy) await db().from("google_business_agency").update(patch).eq("id", 1);
  else await db().from("google_business_logins").update(patch).eq("id", l.id);
  Object.assign(l, patch);
  return t.access_token;
}

async function gget(l: Login, url: string): Promise<any> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${await token(l)}` }, signal: AbortSignal.timeout(30_000) });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message ?? `HTTP ${res.status}`;
    if (res.status === 403 && /has not been used|disabled/i.test(msg)) throw new Error(`Google Business Profile: ${msg} (enable it in Google Cloud Console → APIs & Services → Library).`);
    throw new Error(`Google Business Profile: ${msg}`);
  }
  return data;
}

// Which connected Google account can read a location (remembered for this server instance).
const located = new Map<string, string>();
async function forLocation<T>(id: string, run: (l: Login) => Promise<T>): Promise<T> {
  const all = await logins();
  if (!all.length) throw new Error("Connect the Google account that manages this listing first (Monthly reports › GMB, or Lead intelligence › Lead sources).");
  const known = located.get(id);
  const order = known ? [...all.filter((l) => l.id === known), ...all.filter((l) => l.id !== known)] : all;
  let last: unknown = null;
  for (const l of order) {
    try { const r = await run(l); located.set(id, l.id); return r; } catch (e) { last = e; }
  }
  throw last instanceof Error ? last : new Error("None of the connected Google accounts can read this location.");
}

// A Business Profile location the connected Google accounts manage.
export type GbpPlace = { id: string; key: string; name: string; title: string; address: string | null; website: string | null; placeId: string | null; cid: string | null; mapsUri: string | null };

async function locationsOf(l: Login) {
  const accounts: { name: string }[] = [];
  for (let t = ""; ;) {
    const r = await gget(l, `https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20${t ? `&pageToken=${t}` : ""}`);
    accounts.push(...(r.accounts ?? []));
    if (!(t = r.nextPageToken)) break;
  }
  const out: GbpPlace[] = [];
  for (const a of accounts) {
    for (let t = ""; ;) {
      const r = await gget(l, `https://mybusinessbusinessinformation.googleapis.com/v1/${a.name}/locations?pageSize=100&readMask=name,title,storefrontAddress,websiteUri,metadata${t ? `&pageToken=${t}` : ""}`);
      for (const loc of r.locations ?? []) {
        const sa = loc.storefrontAddress;
        const city = sa?.locality ?? sa?.administrativeArea ?? null;
        const address = sa ? [...(sa.addressLines ?? []), sa.locality, sa.administrativeArea, sa.postalCode].filter(Boolean).join(", ") || null : null;
        out.push({
          id: `${GBP_PREFIX}${a.name}/${loc.name}`, key: String(loc.name), name: `${loc.title}${city ? ` – ${city}` : ""}`,
          title: String(loc.title ?? ""), address, website: loc.websiteUri ?? null, placeId: loc.metadata?.placeId ?? null,
          cid: String(loc.metadata?.mapsUri ?? "").match(/cid=(\d+)/)?.[1] ?? null, mapsUri: loc.metadata?.mapsUri ?? null,
        });
      }
      if (!(t = r.nextPageToken)) break;
    }
  }
  return out;
}

// Every location the connected Google accounts can manage, as report accounts. A location seen by
// several accounts (owner and manager) shows once. Accounts that fail are reported, not fatal.
export async function agencyGbpLocations(scope: LoginScope = "reports"): Promise<{ list: { id: string; name: string; volume: number }[]; errors: string[] }> {
  const all = await logins(scope).catch(() => [] as Login[]);
  const results = await Promise.allSettled(all.map(async (l) => ({ l, locs: await locationsOf(l) })));
  const out = new Map<string, { id: string; name: string; volume: number }>();
  const errors: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "rejected") { errors.push(`${all[i].google_email ?? "Google account"}: ${(r.reason as Error)?.message ?? r.reason}`); return; }
    for (const loc of r.value.locs) {
      if (!out.has(loc.key)) { out.set(loc.key, { id: loc.id, name: loc.name, volume: 0 }); located.set(loc.id, r.value.l.id); }
    }
  });
  return { list: [...out.values()].sort((x, y) => x.name.localeCompare(y.name)), errors };
}

const parts = (id: string) => {
  const m = id.slice(GBP_PREFIX.length).match(/^(accounts\/[\w-]+)\/(locations\/[\w-]+)$/);
  if (!m) throw new Error("Choose the Google Business Profile location again.");
  return { account: m[1], location: m[2] };
};

// Daily numbers for a month, in the same shape (and field names) as Windsor.ai's rows.
const METRICS: Record<string, string> = {
  BUSINESS_IMPRESSIONS_DESKTOP_MAPS: "business_impressions_desktop_maps", BUSINESS_IMPRESSIONS_DESKTOP_SEARCH: "business_impressions_desktop_search",
  BUSINESS_IMPRESSIONS_MOBILE_MAPS: "business_impressions_mobile_maps", BUSINESS_IMPRESSIONS_MOBILE_SEARCH: "business_impressions_mobile_search",
  CALL_CLICKS: "call_clicks", WEBSITE_CLICKS: "website_clicks", BUSINESS_DIRECTION_REQUESTS: "business_direction_requests",
  BUSINESS_CONVERSATIONS: "business_conversations", BUSINESS_BOOKINGS: "business_bookings",
};
export async function gbpDailyRows(id: string, range: { from: string; to: string }): Promise<Record<string, any>[]> {
  const { location } = parts(id);
  const [fy, fm, fd] = range.from.split("-").map(Number);
  const [ty, tm, td] = range.to.split("-").map(Number);
  const q = new URLSearchParams();
  for (const k of Object.keys(METRICS)) q.append("dailyMetrics", k);
  Object.entries({ "dailyRange.startDate.year": fy, "dailyRange.startDate.month": fm, "dailyRange.startDate.day": fd, "dailyRange.endDate.year": ty, "dailyRange.endDate.month": tm, "dailyRange.endDate.day": td })
    .forEach(([k, v]) => q.set(k, String(v)));
  const r = await forLocation(id, (l) => gget(l, `https://businessprofileperformance.googleapis.com/v1/${location}:fetchMultiDailyMetricsTimeSeries?${q}`));
  const days = new Map<string, Record<string, any>>();
  for (const group of r.multiDailyMetricTimeSeries ?? []) {
    for (const s of group.dailyMetricTimeSeries ?? []) {
      const field = METRICS[s.dailyMetric]; if (!field) continue;
      for (const v of s.timeSeries?.datedValues ?? []) {
        const d = v.date; if (!d) continue;
        const date = `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
        const row = days.get(date) ?? { date };
        row[field] = (Number(row[field]) || 0) + (Number(v.value) || 0);
        days.set(date, row);
      }
    }
  }
  return [...days.values()];
}

// Google reviews of the location: this month's, the overall average and the latest ones.
const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
export async function gbpReviews(id: string, range: { from: string; to: string }) {
  const { account, location } = parts(id);
  const all: { author: string; rating: number; text: string; date: string; replied: boolean }[] = [];
  let overall: number | null = null, total = 0;
  for (let t = "", pages = 0; pages < 10; pages++) {
    const page = t;
    const r = await forLocation(id, (l) => gget(l, `https://mybusiness.googleapis.com/v4/${account}/${location}/reviews?pageSize=50&orderBy=updateTime%20desc${page ? `&pageToken=${page}` : ""}`));
    overall = r.averageRating ?? overall; total = r.totalReviewCount ?? total;
    for (const g of r.reviews ?? []) {
      const date = String(g.createTime ?? "").slice(0, 10);
      all.push({ author: g.reviewer?.displayName ?? "", rating: STARS[g.starRating] ?? 0, text: String(g.comment ?? "").replace(/\(Translated by Google\)[\s\S]*$/i, "").trim().slice(0, 300), date, replied: !!g.reviewReply });
    }
    // Sorted newest first: stop once past the month.
    if (!(t = r.nextPageToken) || all.some((x) => x.date && x.date < range.from)) break;
  }
  const inMonth = all.filter((x) => x.date >= range.from && x.date <= range.to);
  if (!total && !all.length) return null;
  return {
    count: inMonth.length,
    average: inMonth.length ? inMonth.reduce((s, x) => s + x.rating, 0) / inMonth.length : null,
    replied: inMonth.filter((x) => x.replied).length,
    total, overall: overall ?? null,
    latest: inMonth.slice(0, 8).map(({ author, rating, text, date }) => ({ author, rating, text, date })),
  };
}

// Every location the connected Google accounts manage, with its website and Maps ids (Review
// management uses these to find listings Google Maps search doesn't show, such as service-area
// businesses without a public address).
let placesCache: { at: number; list: GbpPlace[] } | null = null;
export async function agencyGbpPlaces(): Promise<GbpPlace[]> {
  if (placesCache && Date.now() - placesCache.at < 10 * 60_000) return placesCache.list;
  const all = await logins("all").catch(() => [] as Login[]);
  const results = await Promise.allSettled(all.map(async (l) => ({ l, locs: await locationsOf(l) })));
  const out = new Map<string, GbpPlace>();
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const loc of r.value.locs) if (!out.has(loc.key)) { out.set(loc.key, loc); located.set(loc.id, r.value.l.id); }
  }
  const list = [...out.values()];
  if (list.length) placesCache = { at: Date.now(), list };
  return list;
}

// All of a location's Google reviews (newest first, up to "max"), straight from Google.
export async function gbpAllReviews(id: string, max = 500) {
  const { account, location } = parts(id);
  const reviews: any[] = [];
  let average: number | null = null, total: number | null = null;
  for (let t = "", pages = 0; pages < Math.ceil(max / 50); pages++) {
    const page = t;
    const r = await forLocation(id, (l) => gget(l, `https://mybusiness.googleapis.com/v4/${account}/${location}/reviews?pageSize=50&orderBy=updateTime%20desc${page ? `&pageToken=${page}` : ""}`));
    average = r.averageRating ?? average; total = r.totalReviewCount ?? total;
    reviews.push(...(r.reviews ?? []));
    if (!(t = r.nextPageToken)) break;
  }
  return { reviews: reviews.slice(0, max), average, total, stars: STARS };
}
