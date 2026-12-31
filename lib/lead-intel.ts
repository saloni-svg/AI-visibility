import { randomBytes } from "node:crypto";
import { db } from "./supabase";
import type { Profile } from "./users";
import type { AgencyClient } from "./agency-shared";
import { crmLeadRecords } from "./lead-sources";
import { adsSpend, callrailCompanies, callrailWebhook, callToLead, syncConnectors, type CallRail, type ConnectorRow, type SourceKey } from "./lead-connectors";
import { appUrl } from "./email";
import { windsor } from "./windsor";
import { CHANNELS, LI_STATUS, channelOf, type Channel, type LiClient, type LiClientRow, type LiDaily, type LiLead, type LiStatus, type Via, LI_QUALITY, type LiQuality } from "./lead-intel-shared";

// Agency › Lead intelligence. Each tracked client gets a lead address (/api/leads/in/<key>) that
// website forms (through the snippet, /t.js), GoHighLevel workflows, Google Ads lead forms, call
// tracking and Zapier send leads to, the moment they come in. GoHighLevel / monday.com are also
// read every few minutes while someone has the page open, so stages and won / lost stay current.
// Owners and admins add and remove clients and see them all; team members see the clients they're
// on (Agency dashboard › team), and can work their leads.

export const LI_SETUP = "Run supabase/migrations/0029_lead_intelligence.sql in the Supabase SQL editor to use Lead intelligence.";
const missing = (m: string) => /li_clients|li_leads|does not exist|schema cache/.test(m);
const isManager = (me: Pick<Profile, "role">) => me.role === "owner" || me.role === "admin";
export const canManageLi = isManager;

type Row = Omit<LiClient, "name" | "website" | "team" | "callrail"> & { agency_clients: Pick<AgencyClient, "name" | "website" | "team"> | null; secret?: string; callrail?: CallRail | null };
const toClient = (r: Row): LiClient => {
  const { agency_clients: a, secret: _s, callrail: cr, ...rest } = r;
  return { ...rest, callrail: cr ? { company_name: cr.company_name, webhook: cr.webhook } : null, name: a?.name ?? "Removed client", website: a?.website ?? null, team: a?.team ?? [] };
};
// Account managers also see the clients ticked for them in Profile › Users.
// Client logins (Client dashboard) see only their own Lead intelligence client.
const canSee = (me: Profile, c: Pick<LiClient, "id" | "team" | "client_id">) =>
  me.role === "client" ? !!me.li_client_id && c.id === me.li_client_id
    : isManager(me) || c.team.includes(me.id) || (me.client_ids ?? []).includes(c.client_id);

// Supabase returns at most 1,000 rows a request: read in pages.
async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, cap = 50_000): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < cap; i += 1000) {
    const { data, error } = await page(i, i + 999);
    if (error) throw new Error(missing(error.message) ? LI_SETUP : error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

export async function listLiClients(me: Profile): Promise<{ clients: LiClientRow[]; ready: boolean }> {
  const { data, error } = await db().from("li_clients").select("*, agency_clients(name, website, team)");
  if (error) return { clients: [], ready: false };
  const clients = ((data ?? []) as unknown as Row[]).filter((r) => !(r as { removed_at?: string | null }).removed_at).map(toClient).filter((c) => canSee(me, c)); // not in Trash
  if (!clients.length) return { clients: [], ready: true };
  type T = { li_client: string; received_at: string; removed_at?: string | null };
  const ids = clients.map((c) => c.id);
  const times = (await allRows<T>((a, b) => db().from("li_leads").select("li_client, received_at, removed_at").in("li_client", ids).order("received_at", { ascending: false }).range(a, b))
    .catch(() => allRows<T>((a, b) => db().from("li_leads").select("li_client, received_at").in("li_client", ids).order("received_at", { ascending: false }).range(a, b)))) // before migration 0033
    .filter((t) => !t.removed_at);
  const by = new Map<string, string[]>();
  for (const t of times) { const l = by.get(t.li_client) ?? []; l.push(t.received_at); by.set(t.li_client, l); }
  return { clients: clients.map((c) => ({ ...c, times: by.get(c.id) ?? [], last_lead: by.get(c.id)?.[0] ?? null })).sort((a, b) => a.name.localeCompare(b.name)), ready: true };
}

// Just names, for the client switcher in Lead intelligence (the clients this person can open).
export async function liClientNames(me: Profile): Promise<{ id: string; name: string; website: string | null }[]> {
  const { data, error } = await db().from("li_clients").select("*, agency_clients(name, website, team)");
  if (error) return [];
  return ((data ?? []) as unknown as { id: string; client_id: string; removed_at?: string | null; agency_clients: Pick<AgencyClient, "name" | "website" | "team"> | null }[])
    .filter((r) => !r.removed_at && r.agency_clients && canSee(me, { id: r.id, client_id: r.client_id, team: r.agency_clients.team ?? [] }))
    .map((r) => ({ id: r.id, name: r.agency_clients!.name, website: r.agency_clients!.website ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getLiClient(me: Profile, id: string, withSecret = false, inTrashToo = false): Promise<LiClient & { secret?: string }> {
  const { data, error } = await db().from("li_clients").select("*, agency_clients(name, website, team)").eq("id", id).single();
  if (error) throw new Error(missing(error.message) ? LI_SETUP : "This client isn't in Lead intelligence.");
  if (!inTrashToo && (data as { removed_at?: string | null }).removed_at) throw new Error("This client is in Trash. Put it back from Lead intelligence › Trash to open it.");
  const c = toClient(data as Row);
  if (!canSee(me, c)) throw new Error("You can only open the clients you work on.");
  return withSecret && isManager(me) ? { ...c, secret: (data as Row).secret } : c;
}

const code = (n: number) => randomBytes(n).toString("base64url").replace(/[-_]/g, "").slice(0, n).toLowerCase();

export async function addLiClient(me: Profile, clientId: string, services: string[]) {
  if (!isManager(me)) throw new Error("Only owners and admins can add clients to Lead intelligence.");
  const { data: client, error: e1 } = await db().from("agency_clients").select("id, name").eq("id", clientId).single();
  if (e1 || !client) throw new Error("Choose a client from the Agency dashboard.");
  const { data: rs } = await db().from("report_settings").select("*").eq("client_id", clientId).maybeSingle();
  const prefix = (client.name as string).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 3) || "c";
  const row = {
    client_id: clientId, created_by: me.id,
    services: [...new Set(services.filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim().slice(0, 60)))].slice(0, 20),
    key: `${prefix}-${code(8)}`, secret: code(24),
    crm_account: (rs as { leads_account?: string | null } | null)?.leads_account ?? null, // the one Monthly reports already uses
  };
  const { data, error } = await db().from("li_clients").insert(row).select("id").single();
  if (error && /duplicate|unique/.test(error.message)) {
    const { data: old } = await db().from("li_clients").select("*").eq("client_id", clientId).maybeSingle();
    throw new Error((old as { removed_at?: string | null } | null)?.removed_at ? "That client is in Trash. Open Lead intelligence › Trash and click Put back." : "That client is already in Lead intelligence.");
  }
  if (error) throw new Error(missing(error.message) ? LI_SETUP : error.message);
  return data.id as string;
}

export async function updateLiClient(me: Profile, id: string, patch: { services?: string[]; crm_account?: string | null }) {
  if (!isManager(me)) throw new Error("Only owners and admins can change this.");
  const p: Record<string, unknown> = {};
  if (patch.services) p.services = patch.services.filter((s) => typeof s === "string").map((s) => s.trim().slice(0, 60)).slice(0, 20);
  if (patch.crm_account !== undefined) {
    if (patch.crm_account && !/^(ghl|monday):[0-9a-f-]{36}(:[\w-]+)?$/.test(patch.crm_account)) throw new Error("Choose the GoHighLevel sub-account or monday.com board again.");
    Object.assign(p, { crm_account: patch.crm_account, synced_at: null, sync_error: null });
  }
  const { error } = await db().from("li_clients").update(p).eq("id", id);
  if (error) throw new Error(error.message);
}

// Moves the client to Trash (lib/trash.ts); deleting for good happens there.
export async function removeLiClient(me: Profile, id: string) {
  const { trashClient } = await import("./trash");
  await trashClient(me, id);
}

const LEAD_COLS = "*"; // every column, so leads still load before migration 0032 (quality) has run
const fixLead = (l: LiLead): LiLead => ({ ...l, value: l.value == null ? null : Number(l.value) });

export async function clientLeads(me: Profile, id: string): Promise<LiLead[]> {
  await getLiClient(me, id);
  const rows = await allRows<LiLead>((a, b) => db().from("li_leads").select(LEAD_COLS).eq("li_client", id).order("received_at", { ascending: false }).range(a, b), 20_000);
  return rows.filter((l) => !l.removed_at).map(fixLead);
}

// What changed since the page last looked: new and updated leads, and the client's live status.
// Reads GoHighLevel / monday.com first when they haven't been read for a few minutes.
export async function pollLeads(me: Profile, id: string, since: string) {
  const c = await getLiClient(me, id);
  await Promise.all([syncCrm(c).catch(() => {}), connectorRow(id).then((r) => r && syncConnectors(r)).catch(() => {})]);
  const { data, error } = await db().from("li_leads").select(LEAD_COLS).eq("li_client", id).gt("updated_at", since).order("updated_at").limit(2000);
  if (error) throw new Error(error.message);
  const { data: fresh } = await db().from("li_clients").select("*").eq("id", id).single();
  const f = (fresh ?? {}) as LiClient;
  return { leads: ((data ?? []) as LiLead[]).map(fixLead), client: { synced_at: f.synced_at, sync_error: f.sync_error, snippet_seen_at: f.snippet_seen_at, snippet_host: f.snippet_host, source_sync: f.source_sync ?? null } };
}

// ---- GoHighLevel / monday.com ----
const SYNC_EVERY = 3 * 60_000;
// A stage name to the page's simple status (won / lost come from the tool itself).
function crmStatus(status: "open" | "won" | "lost", stage: string): LiStatus {
  if (status !== "open") return status;
  if (/qualif|quote|proposal|estimate|appointment|booked|meeting|negotiat|pending|follow/i.test(stage)) return "qualified";
  if (/contact|call|respond|replied|reached|attempt|engaged/i.test(stage)) return "contacted";
  return "new";
}

export async function syncCrm(c: Pick<LiClient, "id" | "crm_account" | "synced_at">, force = false) {
  if (!c.crm_account) return;
  const last = c.synced_at ? Date.parse(c.synced_at) : 0;
  if (!force && Date.now() - last < SYNC_EVERY) return;
  // Claim this run, so two open pages don't both read GoHighLevel at once.
  const now = new Date().toISOString();
  let claim = db().from("li_clients").update({ synced_at: now }).eq("id", c.id);
  claim = c.synced_at ? claim.eq("synced_at", c.synced_at) : claim.is("synced_at", null);
  const { data: got } = await claim.select("id");
  if (!got?.length) return;
  const via: Via = c.crm_account.startsWith("ghl:") ? "ghl" : "monday";
  // The first read goes back a year; later ones re-read the last 45 days (stages change).
  const from = new Date(Date.now() - (last ? 45 : 365) * 86_400_000).toISOString().slice(0, 10);
  try {
    const { leads, problems } = await crmLeadRecords(c.crm_account, from);
    const have = await allRows<{ external_id: string; name: string | null; email: string | null; phone: string | null; status: string; stage: string | null; value: number | null; received_at: string; source_label: string | null }>((a, b) =>
      db().from("li_leads").select("external_id, name, email, phone, status, stage, value, received_at, source_label").eq("li_client", c.id).eq("via", via).range(a, b));
    const old = new Map(have.map((h) => [h.external_id, h]));
    const rows = leads.map((l) => ({
      li_client: c.id, via, external_id: l.id, channel: channelOf(l.source) as Channel,
      name: l.name || null, email: l.email || null, phone: l.phone || null, source_label: l.source || null,
      status: crmStatus(l.status, l.stage), stage: l.stage || null, value: l.value || null, received_at: new Date(l.at).toISOString(),
    })).filter((r) => {
      const o = old.get(r.external_id);
      // Unchanged leads aren't written again (the page only fetches what changed).
      return !o || o.status !== r.status || (o.stage ?? null) !== r.stage || Number(o.value ?? 0) !== Number(r.value ?? 0)
        || (o.name ?? null) !== r.name || (o.email ?? null) !== r.email || (o.phone ?? null) !== r.phone || (o.source_label ?? null) !== r.source_label;
    }).map((r) => {
      const o = old.get(r.external_id);
      // A lead that came in through the lead address first keeps its channel and time.
      return { ...r, updated_at: now, ...(o ? { received_at: o.received_at } : {}), ...(o && o.status !== r.status ? { status_at: now } : {}) };
    });
    for (let i = 0; i < rows.length; i += 500) {
      const part = rows.slice(i, i + 500);
      const fresh = part.filter((r) => !old.has(r.external_id)), seen = part.filter((r) => old.has(r.external_id));
      if (fresh.length) { const { error } = await db().from("li_leads").upsert(fresh, { onConflict: "li_client,via,external_id" }); if (error) throw new Error(error.message); }
      for (const r of seen) {
        const { channel: _c, li_client: _l, via: _v, ...patch } = r;
        await db().from("li_leads").update(patch).eq("li_client", c.id).eq("via", via).eq("external_id", r.external_id);
      }
    }
    await db().from("li_clients").update({ sync_error: problems.length ? problems.join(" ").slice(0, 500) : null }).eq("id", c.id);
  } catch (e) {
    await db().from("li_clients").update({ sync_error: (e as Error).message.slice(0, 500) }).eq("id", c.id);
  }
}

export async function syncNow(me: Profile, id: string) {
  if (me.role === "client") throw new Error("Not available.");
  const c = await getLiClient(me, id);
  if (!c.crm_account) throw new Error("Choose a GoHighLevel sub-account or monday.com board first.");
  await syncCrm(c, true);
}

// ---- Working the leads ----
const text = (v: unknown, max = 300) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

async function leadFor(me: Profile, leadId: string): Promise<LiLead> {
  const { data, error } = await db().from("li_leads").select(LEAD_COLS).eq("id", leadId).single();
  if (error) throw new Error("Lead not found.");
  await getLiClient(me, (data as LiLead).li_client);
  return data as LiLead;
}

export async function updateLiLead(me: Profile, leadId: string, patch: { status?: LiStatus; owner?: string | null; contacted?: boolean; value?: number | null; quality?: LiQuality | null }) {
  const l = await leadFor(me, leadId);
  // Client logins mark quality and stage only (not who handles it or its value).
  if (me.role === "client" && (patch.owner !== undefined || patch.value !== undefined)) throw new Error("Not available.");
  const now = new Date().toISOString();
  const p: Record<string, unknown> = { updated_at: now };
  if (patch.status !== undefined) {
    if (!(patch.status in LI_STATUS)) throw new Error("Unknown status.");
    if (l.via === "ghl" || l.via === "monday") throw new Error(`This lead's stage comes from ${l.via === "ghl" ? "GoHighLevel" : "monday.com"}: change it there.`);
    Object.assign(p, { status: patch.status, status_at: now });
    if (patch.status !== "new" && !l.first_reply_at) p.first_reply_at = now;
  }
  if (patch.owner !== undefined) p.owner = patch.owner && /^[0-9a-f-]{36}$/i.test(patch.owner) ? patch.owner : null;
  if (patch.contacted) { p.first_reply_at = l.first_reply_at ?? now; if (l.status === "new" && l.via !== "ghl" && l.via !== "monday") Object.assign(p, { status: "contacted", status_at: now }); }
  if (patch.value !== undefined) p.value = patch.value == null || !Number.isFinite(patch.value) || patch.value < 0 ? null : Math.round(patch.value * 100) / 100;
  if (patch.quality !== undefined) {
    if (patch.quality !== null && !(patch.quality in LI_QUALITY)) throw new Error("Unknown lead quality.");
    p.quality = patch.quality;
  }
  const { error } = await db().from("li_leads").update(p).eq("id", leadId);
  if (error) throw new Error(/quality/.test(error.message) ? "Run supabase/migrations/0032_lead_quality_and_departments.sql in the Supabase SQL editor first." : error.message);
}

export async function removeLiLead(me: Profile, leadId: string) {
  if (!isManager(me)) throw new Error("Only owners and admins can remove leads.");
  await leadFor(me, leadId);
  // Kept but hidden, so a sync from Google Ads / CallRail / GoHighLevel / monday.com doesn't add it again.
  const now = new Date().toISOString();
  const { error } = await db().from("li_leads").update({ removed_at: now, updated_at: now }).eq("id", leadId);
  if (error && /removed_at/.test(error.message)) {
    const { error: e2 } = await db().from("li_leads").delete().eq("id", leadId); // before migration 0033
    if (e2) throw new Error(e2.message);
  } else if (error) throw new Error(error.message);
}

export async function addManualLead(me: Profile, id: string, raw: { name?: string; email?: string; phone?: string; channel?: string; message?: string; received_at?: string; owner?: string | null; value?: number | null }) {
  if (me.role === "client") throw new Error("Not available.");
  await getLiClient(me, id);
  const name = text(raw.name, 160), email = text(raw.email, 160), phone = text(raw.phone, 40);
  if (!name && !email && !phone) throw new Error("Enter the lead's name, email or phone.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("The email doesn't look right.");
  const at = raw.received_at && !Number.isNaN(Date.parse(raw.received_at)) ? new Date(raw.received_at) : new Date();
  if (+at > Date.now() + 60_000) throw new Error("The date is in the future.");
  const channel = raw.channel && raw.channel in CHANNELS ? raw.channel : "manual";
  const { error } = await db().from("li_leads").insert({
    li_client: id, via: "manual", channel, name, email, phone, message: text(raw.message, 4000),
    owner: raw.owner && /^[0-9a-f-]{36}$/i.test(raw.owner) ? raw.owner : null,
    value: raw.value != null && Number.isFinite(raw.value) && raw.value >= 0 ? raw.value : null,
    received_at: at.toISOString(), details: { "Added by": me.full_name?.trim() || me.email },
  });
  if (error) throw new Error(missing(error.message) ? LI_SETUP : error.message);
}

// ---- Leads coming in (the lead address) ----
type Incoming = Record<string, unknown>;
// Field names to one spelling: "First Name", "first-name" and "firstName" all become "first_name".
const lower = (o: Incoming) => new Map(Object.entries(o).map(([k, v]) => [k.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/[\s-]+/g, "_"), v]));
const pick = (m: Map<string, unknown>, ...keys: string[]) => { for (const k of keys) { const v = m.get(k); if (v != null && String(v).trim()) return String(v).trim(); } return null; };
const host = (u: string | null) => { try { return u ? new URL(u).hostname.replace(/^www\./, "") : ""; } catch { return ""; } };

// Where a website visitor came from, from what the snippet saw when they landed.
export function attribution(a: Incoming, siteHost: string): { channel: Channel; label: string; campaign: string | null; keyword: string | null } {
  const m = lower(a);
  const src = (pick(m, "utm_source") ?? "").toLowerCase(), med = (pick(m, "utm_medium") ?? "").toLowerCase();
  const campaign = pick(m, "utm_campaign"), keyword = pick(m, "utm_term");
  const ref = host(pick(m, "referrer"));
  if (pick(m, "gclid", "gbraid", "wbraid") || (/google/.test(src) && /cpc|ppc|paid/.test(med))) return { channel: "google_ads", label: "Google Ads", campaign, keyword };
  if (/gmb|gbp|business|maps/.test(src + med)) return { channel: "gbp", label: "Google Business Profile", campaign, keyword };
  if (pick(m, "fbclid") && /cpc|paid|ad/.test(med)) return { channel: "meta", label: "Meta ads", campaign, keyword };
  if (/facebook|instagram|\bfb\b|\big\b|meta/.test(src)) return /cpc|paid|ad/.test(med) ? { channel: "meta", label: "Meta ads", campaign, keyword } : { channel: "social", label: src, campaign, keyword };
  if (pick(m, "fbclid")) return { channel: "social", label: "Facebook / Instagram", campaign, keyword };
  if (src) return { channel: channelOf(`${src} ${med}`) === "other" ? "referral" : channelOf(`${src} ${med}`), label: [src, med].filter(Boolean).join(" / "), campaign, keyword };
  if (ref && ref !== siteHost) {
    if (/google\.|bing\.|yahoo\.|duckduckgo\.|ecosia\./.test(ref)) return { channel: "seo", label: `Organic (${ref})`, campaign, keyword };
    if (/facebook|instagram|linkedin|t\.co|twitter|tiktok|youtube|pinterest/.test(ref)) return { channel: "social", label: ref, campaign, keyword };
    return { channel: "referral", label: ref, campaign, keyword };
  }
  return { channel: "website", label: "Direct", campaign, keyword };
}

const NAME_KEYS = ["name", "full_name", "fullname", "your_name", "contact_name", "customer_name", "caller_name", "first_name"];
const EMAIL_KEYS = ["email", "email_address", "your_email", "e_mail", "contact_email", "customer_email"];
const PHONE_KEYS = ["phone", "phone_number", "telephone", "tel", "mobile", "your_phone", "contact_phone", "customer_phone_number", "caller_number", "from", "caller"];
const MSG_KEYS = ["message", "your_message", "comments", "comment", "notes", "enquiry", "inquiry", "details", "description", "how_can_we_help"];
const SKIP_KEYS = /pass|card|cvv|cvc|ssn|token|nonce|captcha|recaptcha|honeypot|_wp|^_|g-recaptcha|security/i;

function flatFields(o: Incoming, keepOut: Set<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(o)) {
    if (SKIP_KEYS.test(k) || keepOut.has(k.toLowerCase())) continue;
    if (v == null || typeof v === "object") continue;
    const s = String(v).trim(); if (!s || s.length > 2000) continue;
    out[k.slice(0, 60)] = s.slice(0, 1000);
    if (Object.keys(out).length >= 40) break;
  }
  return out;
}

export async function ingestLead(key: string, body: Incoming): Promise<{ status: number; message: string }> {
  if (!/^[a-z0-9]{1,3}-[a-z0-9]{6,12}$/.test(key)) return { status: 404, message: "Unknown lead address." };
  const { data: c, error } = await db().from("li_clients").select("id, secret, agency_clients(website)").eq("key", key).maybeSingle();
  if (error || !c) return { status: 404, message: "Unknown lead address." };
  const client = c as unknown as { id: string; secret: string; agency_clients: { website: string | null } | null };
  const siteHost = (client.agency_clients?.website ?? "").replace(/^www\./, "").split("/")[0];

  // The website snippet saying it's installed.
  if (body.t === "ping") {
    const h = host(typeof body.url === "string" ? body.url : null);
    await db().from("li_clients").update({ snippet_seen_at: new Date().toISOString(), snippet_host: h || null }).eq("id", client.id);
    return { status: 204, message: "" };
  }
  // Too many leads in an hour: something is flooding the address.
  const { count } = await db().from("li_leads").select("id", { count: "exact", head: true }).eq("li_client", client.id).gt("created_at", new Date(Date.now() - 3_600_000).toISOString());
  if ((count ?? 0) > 500) return { status: 429, message: "Too many leads in the last hour." };

  let row: Record<string, unknown>;
  if (body.t === "form") {
    // From the website snippet: the form's fields and where the visitor came from.
    const f = (body.fields && typeof body.fields === "object" ? body.fields : {}) as Incoming;
    const m = lower(f);
    const a = attribution((body.attr && typeof body.attr === "object" ? body.attr : {}) as Incoming, siteHost);
    const first = pick(m, "first_name", "fname"), last = pick(m, "last_name", "lname");
    const email = pick(m, ...EMAIL_KEYS) ?? Object.values(f).map(String).find((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) ?? null;
    const name = pick(m, ...NAME_KEYS.filter((k) => k !== "first_name")) ?? ([first, last].filter(Boolean).join(" ") || null);
    const page = typeof body.url === "string" ? body.url.slice(0, 500) : null;
    if (!email && !pick(m, ...PHONE_KEYS) && !name) return { status: 204, message: "" }; // a search box or newsletter field with nothing to keep
    row = {
      via: "snippet", channel: a.channel, source_label: a.label, campaign: a.campaign, keyword: a.keyword, page,
      name, email, phone: pick(m, ...PHONE_KEYS), message: pick(m, ...MSG_KEYS),
      details: { ...flatFields(f, new Set()), ...(typeof body.landing === "string" ? { "Landing page": body.landing.slice(0, 300) } : {}) },
    };
  } else if (Array.isArray(body.user_column_data) || "google_key" in body) {
    // Google Ads lead form webhook.
    if (String(body.google_key ?? "") !== client.secret) return { status: 401, message: "Wrong key. Copy the secret key from Lead sources in RyzeIQ." };
    const cols = new Map(((body.user_column_data ?? []) as { column_id?: string; column_name?: string; string_value?: string }[])
      .map((x) => [String(x.column_id ?? x.column_name ?? "").toUpperCase(), String(x.string_value ?? "")]));
    const extra: Record<string, string> = {};
    for (const [k, v] of cols) if (!/FULL_NAME|FIRST_NAME|LAST_NAME|EMAIL|PHONE_NUMBER/.test(k) && v) extra[k.replace(/_/g, " ").toLowerCase()] = v.slice(0, 500);
    row = {
      via: "google_ads_form", external_id: text(body.lead_id, 120), channel: "google_ads", source_label: body.is_test ? "Google Ads lead form (test)" : "Google Ads lead form",
      name: cols.get("FULL_NAME") || [cols.get("FIRST_NAME"), cols.get("LAST_NAME")].filter(Boolean).join(" ") || null,
      email: cols.get("EMAIL") || null, phone: cols.get("PHONE_NUMBER") || null,
      campaign: text(body.campaign_id, 120) ? `Campaign ${body.campaign_id}` : null, details: extra,
    };
  } else if (body.customer_phone_number && (body.tracking_phone_number || body.resource_id || body.answered !== undefined)) {
    // CallRail's "call completed" webhook (set up by Connect CallRail): same record as the 3-minute read.
    const { via, external_id, ...rest } = callToLead({ ...body, id: body.id ?? body.resource_id });
    row = { via, external_id: external_id || null, ...rest };
    delete row.received_at;
  } else {
    // GoHighLevel workflows, call tracking, Zapier / Make, form plugins: read common field names.
    const m = lower(body);
    const contact = (body.contact && typeof body.contact === "object" ? body.contact : {}) as Incoming;
    const cm = lower(contact);
    const ghlId = pick(m, "contact_id") ?? pick(cm, "id");
    const isCall = !!pick(m, "customer_phone_number", "callsid", "call_sid", "duration", "call_duration", "recording", "recording_url");
    const label = pick(m, "source", "lead_source", "contact_source", "utm_source", "channel", "medium") ?? pick(cm, "source");
    const first = pick(m, "first_name") ?? pick(cm, "first_name"), last = pick(m, "last_name") ?? pick(cm, "last_name");
    const name = pick(m, ...NAME_KEYS.filter((k) => k !== "first_name"), "customer_name") ?? pick(cm, "name", "full_name", "contact_name") ?? ([first, last].filter(Boolean).join(" ") || null);
    const phone = pick(m, ...PHONE_KEYS) ?? pick(cm, "phone");
    const email = pick(m, ...EMAIL_KEYS) ?? pick(cm, "email");
    if (!name && !phone && !email) return { status: 400, message: "Send at least a name, email or phone." };
    const channel: Channel = isCall ? (label && channelOf(label) !== "other" ? channelOf(label) : "phone") : label ? channelOf(label) : "other";
    const dur = pick(m, "duration", "call_duration");
    row = {
      via: ghlId ? "ghl" : "webhook", external_id: ghlId ?? text(pick(m, "id", "lead_id", "callsid", "call_sid", "submission_id"), 120),
      channel, source_label: isCall ? `Phone call${label ? ` · ${label}` : ""}` : label,
      name, email, phone, message: pick(m, ...MSG_KEYS),
      campaign: pick(m, "campaign", "utm_campaign", "campaign_name"), keyword: pick(m, "keyword", "utm_term", "keywords"), page: pick(m, "page", "page_url", "landing_page", "url"),
      details: { ...flatFields(body, new Set(["contact", "customdata"])), ...(dur ? { "Call length": `${dur} s` } : {}) },
    };
  }
  const now = new Date().toISOString();
  // The same person sending a form again within 30 minutes (a retry after a mistake): one lead.
  if (row.via === "snippet" && (row.email || row.phone)) {
    const recent = new Date(Date.now() - 30 * 60_000).toISOString();
    const match = row.email ? ["email", String(row.email)] : ["phone", String(row.phone)];
    const { data: dup } = await db().from("li_leads").select("id").eq("li_client", client.id).eq("via", "snippet").eq(match[0], match[1]).gt("received_at", recent).limit(1);
    if (dup?.length) {
      const { via: _v, channel: _c, ...patch } = row;
      await db().from("li_leads").update({ ...patch, updated_at: now }).eq("id", dup[0].id);
      return { status: 200, message: "Lead updated." };
    }
  }
  const insert = { li_client: client.id, ...row, name: text(row.name, 160), email: text(row.email, 160), phone: text(row.phone, 40), message: text(row.message, 4000), received_at: now, updated_at: now };
  const { error: e2 } = await db().from("li_leads").insert(insert);
  if (e2 && /duplicate|unique/.test(e2.message)) return { status: 200, message: "Already received." };
  if (e2) return { status: 500, message: "Couldn't save the lead." };
  return { status: 201, message: "Lead received." };
}

// ---- Ad spend, for cost per lead / customer (the Google Ads and Meta accounts chosen in Monthly reports) ----
const spendCache = new Map<string, { at: number; v: Partial<Record<Channel, number>> }>();
export async function adSpend(c: Pick<LiClient, "client_id" | "ads_account">, from: string, to: string): Promise<{ spend: Partial<Record<Channel, number>>; note: string | null }> {
  const clientId = c.client_id;
  const { data: rs } = await db().from("report_settings").select("ads_account, meta_account").eq("client_id", clientId).maybeSingle();
  const direct = c.ads_account ?? null; // connected on Lead sources: read from Google Ads itself
  const ads = direct ? null : (rs as { ads_account?: string | null } | null)?.ads_account, meta = (rs as { meta_account?: string | null } | null)?.meta_account;
  if (!direct && !ads && !meta) return { spend: {}, note: "Connect Google Ads on Lead sources (and Meta in Monthly reports) to see costs." };
  const k = `${clientId}|${from}|${to}|${direct}|${ads}|${meta}`;
  const hit = spendCache.get(k);
  if (hit && Date.now() - hit.at < 30 * 60_000) return { spend: hit.v, note: null };
  const sum = (rows: Record<string, unknown>[]) => rows.reduce((s, r) => s + (Number(r.spend) || 0), 0);
  const windsorOn = !!process.env.WINDSOR_API_KEY;
  const [g, f] = await Promise.all([
    direct ? adsSpend(direct, from, to).then((x) => x.spend).catch(() => null)
    : ads && windsorOn ? windsor("google_ads", { from, to, accounts: [ads], fields: ["date", "spend"], maxRows: 5000 }).then(sum).catch(() => null) : null,
    meta && windsorOn ? windsor("facebook", { from, to, accounts: [meta], fields: ["date", "spend"], maxRows: 5000 }).then(sum).catch(() => null) : null,
  ]);
  const v: Partial<Record<Channel, number>> = {};
  if (g != null) v.google_ads = Math.round(g * 100) / 100;
  if (f != null) v.meta = Math.round(f * 100) / 100;
  spendCache.set(k, { at: Date.now(), v });
  return { spend: v, note: null };
}

// ---- Connected accounts (migration 0030) ----
const CONN_SETUP = "Run supabase/migrations/0030_lead_intel_connections.sql in the Supabase SQL editor to connect accounts here.";
const connErr = (m: string) => (/ads_account|ads_name|gbp_name|gbp_location|callrail|source_sync|li_daily|schema cache/.test(m) ? CONN_SETUP : m);

async function connectorRow(id: string): Promise<ConnectorRow | null> {
  const { data, error } = await db().from("li_clients").select("id, key, ads_account, gbp_location, callrail, source_sync").eq("id", id).single();
  return error ? null : (data as ConnectorRow);
}

export async function clientDaily(me: Profile, id: string): Promise<LiDaily[]> {
  await getLiClient(me, id);
  const { data, error } = await db().from("li_daily").select("day, calls, website_clicks, directions").eq("li_client", id).order("day");
  return error ? [] : (data as LiDaily[]);
}

export async function setConnection(me: Profile, id: string, patch: { ads_account?: string | null; gbp_location?: string | null; name?: string | null }) {
  if (!isManager(me)) throw new Error("Only owners and admins can connect accounts.");
  const p: Record<string, unknown> = {};
  if (patch.ads_account !== undefined) {
    if (patch.ads_account && !/^\d{6,12}(@\d{6,12})?$/.test(patch.ads_account)) throw new Error("Choose the Google Ads account again.");
    p.ads_account = patch.ads_account; p.ads_name = patch.ads_account ? text(patch.name, 200) : null;
  }
  if (patch.gbp_location !== undefined) {
    if (patch.gbp_location && !/^gbp:accounts\/[\w-]+\/locations\/[\w-]+$/.test(patch.gbp_location)) throw new Error("Choose the Business Profile listing again.");
    p.gbp_location = patch.gbp_location; p.gbp_name = patch.gbp_location ? text(patch.name, 200) : null;
  }
  const { data: cur } = await db().from("li_clients").select("source_sync").eq("id", id).single();
  const sync = { ...((cur?.source_sync as Record<string, unknown>) ?? {}) };
  if ("ads_account" in p) delete sync.ads;
  if ("gbp_location" in p) delete sync.gbp;
  const { error } = await db().from("li_clients").update({ ...p, source_sync: sync }).eq("id", id);
  if (error) throw new Error(connErr(error.message));
}

// CallRail: with the key alone, gives the companies to choose from (or connects the only one);
// with a company, saves it and asks CallRail to send each call here instantly.
export async function connectCallrail(me: Profile, id: string, key: string, company?: string): Promise<{ companies?: { id: string; name: string }[]; connected?: string; webhook?: boolean }> {
  if (!isManager(me)) throw new Error("Only owners and admins can connect accounts.");
  const c = await getLiClient(me, id);
  const list = await callrailCompanies(key);
  const pick = company ? list.find((x) => x.id === company) : list.length === 1 ? list[0] : null;
  if (!pick) return { companies: list };
  const [account, companyId] = pick.id.split(":");
  const cr = { key: key.trim(), account, company: companyId, company_name: pick.name };
  const webhook = await callrailWebhook(cr, `${appUrl()}/api/leads/in/${c.key}`);
  const { data: cur } = await db().from("li_clients").select("source_sync").eq("id", id).single();
  const sync = { ...((cur?.source_sync as Record<string, unknown>) ?? {}) }; delete sync.callrail;
  const { error } = await db().from("li_clients").update({ callrail: { ...cr, webhook }, source_sync: sync }).eq("id", id);
  if (error) throw new Error(connErr(error.message));
  return { connected: pick.name, webhook };
}

export async function disconnectCallrail(me: Profile, id: string) {
  if (!isManager(me)) throw new Error("Only owners and admins can change this.");
  const { error } = await db().from("li_clients").update({ callrail: null }).eq("id", id);
  if (error) throw new Error(connErr(error.message));
}

export async function readSourceNow(me: Profile, id: string, source: SourceKey) {
  await getLiClient(me, id);
  const r = await connectorRow(id);
  if (!r) throw new Error(CONN_SETUP);
  await syncConnectors(r, source);
  const { data } = await db().from("li_clients").select("source_sync").eq("id", id).single();
  const err = (data?.source_sync as Record<string, { error: string | null }> | null)?.[source]?.error;
  if (err) throw new Error(err);
}
