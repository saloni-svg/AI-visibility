import { db } from "./supabase";
import { adsClientAccounts, adsSearch } from "./keyword-planner";
import { agencyGbpLocations, gbpDailyRows } from "./gbp-agency";
import type { Channel } from "./lead-intel-shared";

// Lead intelligence: sources connected by choosing an account, no copying needed.
// - Google Ads: lead-form leads and ad spend, through the Google Ads sign-in Keyword research uses.
// - Google Business Profile: daily calls, website clicks and direction requests (Google gives counts only).
// - CallRail: every tracked call, through the client's CallRail API key (and a webhook for instant calls).
// Each is read while someone has the client's Overview open (Google Ads / CallRail every 3 minutes,
// Business Profile every 6 hours: Google updates it once a day).

export type SourceKey = "ads" | "gbp" | "callrail";
export type SourceSync = Partial<Record<SourceKey, { at: string; error: string | null; done?: boolean }>>;
export type CallRail = { key: string; account: string; company: string; company_name: string; webhook: boolean };
export type ConnectorRow = { id: string; ads_account: string | null; gbp_location: string | null; callrail: CallRail | null; source_sync: SourceSync | null; key: string };

const EVERY: Record<SourceKey, number> = { ads: 3 * 60_000, gbp: 6 * 3_600_000, callrail: 3 * 60_000 };
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

// ---- Google Ads ----
const splitAds = (v: string) => { const [id, login] = v.split("@"); return { id, login: login || null }; };

export async function adsAccountOptions() {
  return (await adsClientAccounts()).map((a) => ({ id: a.login ? `${a.id}@${a.login}` : a.id, name: `${a.name} (${a.id.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3")})`, currency: a.currency }));
}

const FIELD: Record<string, string> = { FULL_NAME: "name", FIRST_NAME: "first", LAST_NAME: "last", EMAIL: "email", PHONE_NUMBER: "phone", WORK_EMAIL: "email", WORK_PHONE: "phone" };
async function syncAds(c: ConnectorRow, first: boolean) {
  const { id, login } = splitAds(c.ads_account!);
  // Google keeps lead-form leads for 30 days.
  const since = new Date(Date.now() - (first ? 30 : 3) * 86_400_000).toISOString().slice(0, 19).replace("T", " ");
  // Calls go back 90 days the first time (also for accounts connected before calls were read).
  const { count } = await db().from("li_leads").select("id", { count: "exact", head: true }).eq("li_client", c.id).eq("via", "google_ads_call");
  await syncAdsCalls(c, id, login, first || !count);
  const rows = await adsSearch(id, `SELECT lead_form_submission_data.id, lead_form_submission_data.campaign, lead_form_submission_data.lead_form_submission_fields, lead_form_submission_data.custom_lead_form_submission_fields, lead_form_submission_data.submission_date_time, lead_form_submission_data.gclid FROM lead_form_submission_data WHERE lead_form_submission_data.submission_date_time >= '${since}'`, login);
  if (!rows.length) return;
  const camps = new Map<string, string>();
  try { for (const r of await adsSearch(id, "SELECT campaign.resource_name, campaign.name FROM campaign", login)) camps.set(r.campaign.resourceName, r.campaign.name); } catch { /* names are a nicety */ }
  const leads = rows.map((r) => {
    const d = r.leadFormSubmissionData ?? {};
    const f: Record<string, string> = {};
    const details: Record<string, string> = {};
    for (const x of d.leadFormSubmissionFields ?? []) {
      const k = FIELD[x.fieldType];
      if (k) f[k] = x.fieldValue; else if (x.fieldValue) details[String(x.fieldType).replace(/_/g, " ").toLowerCase()] = String(x.fieldValue).slice(0, 500);
    }
    for (const x of d.customLeadFormSubmissionFields ?? []) if (x.fieldValue) details[String(x.questionText ?? "Question").slice(0, 60)] = String(x.fieldValue).slice(0, 500);
    // "2026-12-09 10:05:00-05:00"
    const at = Date.parse(String(d.submissionDateTime ?? "").replace(" ", "T"));
    return {
      li_client: c.id, via: "google_ads", external_id: String(d.id), channel: "google_ads" as Channel, source_label: "Google Ads lead form",
      name: f.name || [f.first, f.last].filter(Boolean).join(" ") || null, email: f.email || null, phone: f.phone || null,
      campaign: camps.get(d.campaign) ?? null, details,
      received_at: new Date(Number.isNaN(at) ? Date.now() : at).toISOString(), updated_at: new Date().toISOString(),
    };
  });
  const { error } = await db().from("li_leads").upsert(leads, { onConflict: "li_client,via,external_id", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

// Google Ads call details (calls from call ads / call assets and the website's Google forwarding
// number). Google gives the time, length, missed or answered, where the number was shown and the
// caller's country / area code, never the full number. Times are in the account's time zone.
const CALL_TYPE: Record<string, string> = { MANUALLY_DIALED: "Manually dialed", HIGH_END_MOBILE_SEARCH: "Mobile click-to-call" };
const CALL_FROM: Record<string, string> = { AD: "Ad", LANDING_PAGE: "Website" };
function zonedToIso(local: string, tz: string): string {
  const guess = Date.parse(`${local.replace(" ", "T")}Z`);
  if (Number.isNaN(guess)) return new Date().toISOString();
  // How far the time zone is from UTC at that moment.
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(guess)).map((p) => [p.type, p.value]));
  const asLocal = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return new Date(guess - (asLocal - guess)).toISOString();
}
async function syncAdsCalls(c: ConnectorRow, id: string, login: string | null, first: boolean) {
  const tz = (await adsSearch(id, "SELECT customer.time_zone FROM customer LIMIT 1", login))[0]?.customer?.timeZone ?? "UTC";
  const since = new Date(Date.now() - (first ? 90 : 3) * 86_400_000).toISOString().slice(0, 10);
  const rows = await adsSearch(id, `SELECT call_view.resource_name, call_view.start_call_date_time, call_view.call_duration_seconds, call_view.caller_country_code, call_view.caller_area_code, call_view.call_status, call_view.call_tracking_display_location, call_view.type, campaign.name, ad_group.name FROM call_view WHERE call_view.start_call_date_time >= '${since} 00:00:00'`, login);
  if (!rows.length) return;
  const now = new Date().toISOString();
  const leads = rows.map((r) => {
    const v = r.callView ?? {};
    const dur = Number(v.callDurationSeconds ?? 0);
    const missed = v.callStatus === "MISSED";
    const area = [v.callerCountryCode && `+${v.callerCountryCode}`, v.callerAreaCode].filter(Boolean).join(" ");
    return {
      li_client: c.id, via: "google_ads_call", external_id: String(v.resourceName), channel: "google_ads" as Channel,
      source_label: `Google Ads call · ${CALL_FROM[v.callTrackingDisplayLocation] ?? "Ad"}`,
      name: null, email: null, phone: area ? `${area} •••` : null,
      campaign: r.campaign?.name ?? null, keyword: null, message: missed ? "Missed call" : null,
      details: Object.fromEntries(Object.entries({
        "Call status": missed ? "Missed" : "Received", "Duration": `${dur} s`, "Call source": CALL_FROM[v.callTrackingDisplayLocation] ?? String(v.callTrackingDisplayLocation ?? ""),
        "Call type": CALL_TYPE[v.type] ?? String(v.type ?? "").replace(/_/g, " ").toLowerCase(), "Caller country code": v.callerCountryCode ?? null, "Caller area code": v.callerAreaCode ?? null,
        "Ad group": r.adGroup?.name ?? null,
      }).filter(([, x]) => x)) as Record<string, string>,
      received_at: zonedToIso(String(v.startCallDateTime ?? ""), tz), updated_at: now,
    };
  });
  const { error } = await db().from("li_leads").upsert(leads, { onConflict: "li_client,via,external_id", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

// Ad spend for a period, in the account's own currency.
export async function adsSpend(account: string, from: string, to: string): Promise<{ spend: number; currency: string }> {
  const { id, login } = splitAds(account);
  const rows = await adsSearch(id, `SELECT customer.currency_code, metrics.cost_micros FROM customer WHERE segments.date BETWEEN '${from}' AND '${to}'`, login);
  return { spend: rows.reduce((s, r) => s + Number(r.metrics?.costMicros ?? 0), 0) / 1e6, currency: rows[0]?.customer?.currencyCode ?? "" };
}

// ---- Google Business Profile ----
export async function gbpOptions() {
  return agencyGbpLocations("all"); // Monthly reports' Google accounts and those connected for Lead intelligence
}

async function syncGbp(c: ConnectorRow, first: boolean) {
  const rows = await gbpDailyRows(c.gbp_location!, { from: day(Date.now() - (first ? 120 : 14) * 86_400_000), to: day(Date.now()) });
  const data = rows.map((r) => ({ li_client: c.id, day: r.date, calls: Number(r.call_clicks) || 0, website_clicks: Number(r.website_clicks) || 0, directions: Number(r.business_direction_requests) || 0 }));
  if (!data.length) return;
  const { error } = await db().from("li_daily").upsert(data, { onConflict: "li_client,day" });
  if (error) throw new Error(error.message);
}

// ---- CallRail ----
async function callrail(key: string, path: string, init?: { method?: string; body?: unknown }): Promise<any> {
  const res = await fetch(`https://api.callrail.com/v3${path}`, {
    method: init?.method ?? "GET",
    headers: { Authorization: `Token token="${key}"`, "Content-Type": "application/json" },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const data: any = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Error("CallRail didn't accept the API key. In CallRail: Settings → API Keys → Create API V3 Key, then paste it again.");
  if (!res.ok) throw new Error(`CallRail: ${data?.error ?? data?.errors?.[0] ?? `HTTP ${res.status}`}`);
  return data;
}

// The companies (tracked businesses) the key can see.
export async function callrailCompanies(key: string): Promise<{ id: string; name: string }[]> {
  const k = key.trim();
  if (k.length < 20) throw new Error("Paste the CallRail API key.");
  const { accounts = [] } = await callrail(k, "/a.json");
  const out: { id: string; name: string }[] = [];
  for (const a of accounts) {
    const { companies = [] } = await callrail(k, `/a/${a.id}/companies.json?per_page=250&status=active`);
    for (const co of companies) out.push({ id: `${a.id}:${co.id}`, name: accounts.length > 1 ? `${co.name} (${a.name})` : co.name });
  }
  if (!out.length) throw new Error("This CallRail key can't see any active companies.");
  return out;
}

// Asks CallRail to send each finished call to the client's lead address (instant). Reading calls
// every 3 minutes works without it.
export async function callrailWebhook(cr: Omit<CallRail, "webhook">, leadAddress: string): Promise<boolean> {
  try {
    await callrail(cr.key, `/a/${cr.account}/integrations.json`, { method: "POST", body: { company_id: cr.company, type: "Webhooks", config: { post_call_webhook: [leadAddress] } } });
    return true;
  } catch { return false; }
}

const PHONE_SOURCE = (s: string): Channel => {
  const t = s.toLowerCase();
  if (/google ads|adwords|google paid|paid search|ppc/.test(t)) return "google_ads";
  if (/google my business|business profile|gmb|maps/.test(t)) return "gbp";
  if (/facebook|instagram|meta/.test(t)) return /paid|ads/.test(t) ? "meta" : "social";
  if (/organic|seo/.test(t)) return "seo";
  return "phone";
};
export function callToLead(call: any): Record<string, unknown> {
  const source = String(call.source_name ?? call.source ?? "").trim();
  const dur = Number(call.duration) || 0;
  return {
    via: "callrail", external_id: String(call.id ?? call.resource_id ?? ""), channel: PHONE_SOURCE(source),
    source_label: `Phone call${source ? ` · ${source}` : ""}`,
    name: (call.customer_name && !/^[+\d\s()-]+$/.test(call.customer_name) ? String(call.customer_name) : null) || null,
    phone: call.customer_phone_number ? String(call.customer_phone_number) : null,
    campaign: call.campaign ? String(call.campaign) : null, keyword: call.keywords ? String(call.keywords) : null, page: call.landing_page_url ? String(call.landing_page_url).slice(0, 500) : null,
    message: call.answered === false ? "Missed call" : null,
    details: Object.fromEntries(Object.entries({
      "Call length": dur ? `${Math.floor(dur / 60)} min ${dur % 60} s` : null, Answered: call.answered == null ? null : call.answered ? "Yes" : "No",
      Recording: call.recording_player ?? call.recording ?? null, "Tracking number": call.tracking_phone_number ?? null, "First call": call.first_call == null ? null : call.first_call ? "Yes" : "No (called before)",
      City: [call.customer_city, call.customer_state].filter(Boolean).join(", ") || null,
    }).filter(([, v]) => v)) as Record<string, string>,
    received_at: call.start_time ? new Date(call.start_time).toISOString() : new Date().toISOString(),
  };
}

async function syncCallrail(c: ConnectorRow, first: boolean) {
  const cr = c.callrail!;
  const start = day(Date.now() - (first ? 90 : 2) * 86_400_000);
  const fields = "source_name,campaign,keywords,landing_page_url,first_call";
  const now = new Date().toISOString();
  for (let page = 1; page <= 40; page++) {
    const url = `/a/${cr.account}/calls.json?company_id=${cr.company}&start_date=${start}&per_page=250&page=${page}`;
    // If CallRail turns down an extra field, read the calls without the extras.
    const r = await callrail(cr.key, `${url}&fields=${fields}`).catch((e: Error) => (/field/i.test(e.message) ? callrail(cr.key, url) : Promise.reject(e)));
    const calls = r?.calls ?? [];
    if (calls.length) {
      const rows = calls.map((call: any) => ({ li_client: c.id, ...callToLead(call), updated_at: now }));
      const { error } = await db().from("li_leads").upsert(rows, { onConflict: "li_client,via,external_id", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    }
    if (page >= (r?.total_pages ?? 1)) break;
  }
}

// Google's "API has not been used in project … or it is disabled" in plain words.
function friendly(m: string): string {
  const api = m.match(/(Business Profile Performance API|Google Ads API|[\w ]+ API) has not been used in project (\d+)/);
  if (api) return `One-time Google setting: turn on the “${api[1]}” for RyzeIQ's Google Cloud project (${api[2]}), then wait 5 minutes. Owner: open console.cloud.google.com → APIs & Services → Library → search “${api[1]}” → Enable.`;
  return m;
}

// ---- Running them ----
export async function syncConnectors(c: ConnectorRow, force: SourceKey | null = null) {
  const state: SourceSync = { ...(c.source_sync ?? {}) };
  const due = (k: SourceKey) => force === k || !state[k] || Date.now() - Date.parse(state[k]!.at) > EVERY[k];
  const jobs: [SourceKey, boolean, (c: ConnectorRow, first: boolean) => Promise<void>][] = [];
  if (c.ads_account && due("ads")) jobs.push(["ads", !state.ads?.done, syncAds]);
  if (c.gbp_location && due("gbp")) jobs.push(["gbp", !state.gbp?.done, syncGbp]);
  if (c.callrail && due("callrail")) jobs.push(["callrail", !state.callrail?.done, syncCallrail]);
  if (!jobs.length) return;
  // Mark them started first, so pages open at the same time don't all run them.
  const now = new Date().toISOString();
  for (const [k] of jobs) state[k] = { ...state[k], at: now, error: state[k]?.error ?? null };
  await db().from("li_clients").update({ source_sync: state }).eq("id", c.id);
  await Promise.all(jobs.map(async ([k, first, run]) => {
    try { await run(c, first); state[k] = { at: now, error: null, done: true }; }
    catch (e) { state[k] = { at: now, error: friendly((e as Error).message).slice(0, 400), done: !first }; }
  }));
  await db().from("li_clients").update({ source_sync: state }).eq("id", c.id);
}
