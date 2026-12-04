import { db } from "./supabase";
import { tokenRequest } from "./google-business";

// Monthly reports › GMB straight from Google (no Windsor.ai needed): one agency-wide sign-in with
// the Google account that owns or manages the clients' Business Profiles (table
// google_business_agency, migration 0024). Lists every location it can see and reads the monthly
// numbers from the Business Profile Performance API and the reviews from the Business Profile API.
// Google Cloud: enable "Business Profile Performance API" as well as the APIs Review management
// already uses (My Business Account Management, Business Information, Google My Business).

export const GBP_PREFIX = "gbp:"; // gmb_account values from Google: "gbp:accounts/1/locations/2"
const SCOPE = "https://www.googleapis.com/auth/business.manage";

type Login = { google_email: string | null; refresh_token: string; access_token: string | null; expires_at: string | null };

async function login(): Promise<Login | null> {
  const { data, error } = await db().from("google_business_agency").select("*").eq("id", 1).maybeSingle();
  if (error) return null; // migration 0024 not run yet
  return (data as Login) ?? null;
}

export async function agencyGbpInfo(): Promise<{ email: string | null } | null> {
  const l = await login().catch(() => null);
  return l ? { email: l.google_email } : null;
}

export async function saveAgencyGbpLogin(code: string, redirect: string) {
  const t = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: redirect });
  if (!String(t.scope ?? "").split(" ").includes(SCOPE)) {
    throw new Error("Google didn't grant access to your Business Profiles. Click Connect again and tick \"See, edit, create and delete your Google business listings\".");
  }
  if (!t.refresh_token) throw new Error("Google didn't return a refresh token. Remove the app's access at myaccount.google.com/connections and connect again.");
  let email: string | null = null;
  try { email = JSON.parse(Buffer.from(t.id_token!.split(".")[1], "base64url").toString()).email ?? null; } catch { /* no id token */ }
  const { error } = await db().from("google_business_agency").upsert({
    id: 1, google_email: email, refresh_token: t.refresh_token, access_token: t.access_token,
    expires_at: new Date(Date.now() + (t.expires_in - 60) * 1000).toISOString(), created_at: new Date().toISOString(),
  });
  if (error) throw new Error(/google_business_agency/.test(error.message) ? "Run supabase/migrations/0024_agency_google_business.sql in the Supabase SQL editor first." : error.message);
}

export async function disconnectAgencyGbp() {
  const l = await login();
  if (l) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(l.refresh_token)}`, { method: "POST" }).catch(() => null);
  await db().from("google_business_agency").delete().eq("id", 1);
}

async function token(): Promise<string> {
  const l = await login();
  if (!l) throw new Error("Connect Google Business Profile in Monthly reports first.");
  if (l.access_token && l.expires_at && new Date(l.expires_at).getTime() > Date.now()) return l.access_token;
  const t = await tokenRequest({ refresh_token: l.refresh_token, grant_type: "refresh_token" }).catch((e) => {
    throw new Error(`${(e as Error).message}. Connect Google Business Profile again in Monthly reports.`);
  });
  await db().from("google_business_agency").update({ access_token: t.access_token, expires_at: new Date(Date.now() + (t.expires_in - 60) * 1000).toISOString() }).eq("id", 1);
  return t.access_token;
}

async function gget(url: string): Promise<any> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${await token()}` }, signal: AbortSignal.timeout(30_000) });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message ?? `HTTP ${res.status}`;
    if (res.status === 403 && /has not been used|disabled/i.test(msg)) throw new Error(`Google Business Profile: ${msg} (enable it in Google Cloud Console → APIs & Services → Library).`);
    throw new Error(`Google Business Profile: ${msg}`);
  }
  return data;
}

// Every location the agency's Google account can manage, as report accounts.
export async function agencyGbpLocations(): Promise<{ id: string; name: string; volume: number }[]> {
  if (!(await login())) return [];
  const accounts: { name: string }[] = [];
  for (let t = ""; ;) {
    const r = await gget(`https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20${t ? `&pageToken=${t}` : ""}`);
    accounts.push(...(r.accounts ?? []));
    if (!(t = r.nextPageToken)) break;
  }
  const out = new Map<string, { id: string; name: string; volume: number }>();
  for (const a of accounts) {
    for (let t = ""; ;) {
      const r = await gget(`https://mybusinessbusinessinformation.googleapis.com/v1/${a.name}/locations?pageSize=100&readMask=name,title,storefrontAddress${t ? `&pageToken=${t}` : ""}`);
      for (const l of r.locations ?? []) {
        const city = l.storefrontAddress?.locality ?? l.storefrontAddress?.administrativeArea ?? null;
        const id = `${GBP_PREFIX}${a.name}/${l.name}`;
        // The same location can show under several accounts (owner and manager): keep one.
        const key = String(l.name);
        if (!out.has(key)) out.set(key, { id, name: `${l.title}${city ? ` – ${city}` : ""}`, volume: 0 });
      }
      if (!(t = r.nextPageToken)) break;
    }
  }
  return [...out.values()].sort((x, y) => x.name.localeCompare(y.name));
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
  const r = await gget(`https://businessprofileperformance.googleapis.com/v1/${location}:fetchMultiDailyMetricsTimeSeries?${q}`);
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
    const r = await gget(`https://mybusiness.googleapis.com/v4/${account}/${location}/reviews?pageSize=50&orderBy=updateTime%20desc${t ? `&pageToken=${t}` : ""}`);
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
