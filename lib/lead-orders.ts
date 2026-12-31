import { db } from "./supabase";
import type { Profile } from "./users";
import { attribution, getLiClient } from "./lead-intel";
import { channelOf, type Channel } from "./lead-intel-shared";
import type { LiOrder, OrderStatus } from "./lead-orders-shared";
import { trashReady } from "./trash";

// Agency › Lead intelligence › online store orders. Each client's order address
// (/api/leads/orders/<key>) takes Shopify and WooCommerce order webhooks as they are, and any other
// store's orders through Zapier / Make. An order from someone who was already a lead marks that lead
// won, with the order's value, so the Channel scorecard shows which channels bring buyers.

export const ORDERS_SETUP = "Run supabase/migrations/0044_li_orders.sql in the Supabase SQL editor to see online store orders.";
const missing = (m: string) => /li_orders|does not exist|schema cache/.test(m);

type In = Record<string, unknown>;
const obj = (v: unknown): In => (v && typeof v === "object" && !Array.isArray(v) ? (v as In) : {});
const str = (v: unknown) => (v == null ? "" : String(v).trim());
const num = (v: unknown) => { const n = Number(String(v ?? "").replace(/[^\d.-]/g, "")); return Number.isFinite(n) ? n : 0; };
const first = (...v: unknown[]) => { for (const x of v) { const s = str(x); if (s) return s; } return ""; };
const digits = (s: string) => s.replace(/\D/g, "");
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
// The query string of a landing page ("/products/x?utm_source=google&gclid=…") as fields.
const query = (u: string): In => { try { return Object.fromEntries(new URL(u, "https://x.invalid").searchParams); } catch { return {}; } };

type Parsed = {
  platform: "shopify" | "woocommerce" | "other"; external_id: string; order_number: string | null;
  name: string | null; email: string | null; phone: string | null;
  total: number; currency: string | null; status: OrderStatus; items: string | null;
  ordered_at: string; visit: In; inStore: boolean; details: Record<string, string>;
};

const itemsText = (list: unknown, nameKey: string) =>
  Array.isArray(list) ? list.slice(0, 20).map((i) => { const o = obj(i); const q = num(o.quantity) || 1; return `${str(o[nameKey]) || "Item"}${q > 1 ? ` ×${q}` : ""}`; }).join(", ").slice(0, 500) || null : null;
const when = (v: unknown) => { const t = Date.parse(str(v)); return Number.isFinite(t) ? new Date(t).toISOString() : new Date().toISOString(); };

function shopify(b: In, shop: string): Parsed {
  const c = obj(b.customer), bill = obj(b.billing_address);
  const status: OrderStatus = b.test === true ? "test" : b.cancelled_at ? "cancelled"
    : b.financial_status === "refunded" ? "refunded" : b.financial_status === "partially_refunded" ? "partly_refunded"
    : b.financial_status === "voided" ? "cancelled" : /pending|authorized/.test(str(b.financial_status)) ? "pending" : "paid";
  const landing = str(b.landing_site);
  return {
    platform: "shopify", external_id: str(b.id), order_number: first(b.name, b.order_number) || null,
    name: first([str(c.first_name), str(c.last_name)].filter(Boolean).join(" "), bill.name) || null,
    email: first(b.email, b.contact_email, c.email).toLowerCase() || null, phone: first(b.phone, c.phone, bill.phone) || null,
    total: num(b.current_total_price ?? b.total_price), currency: first(b.currency, b.presentment_currency) || null,
    status, items: itemsText(b.line_items, "title"), ordered_at: when(b.created_at ?? b.processed_at),
    visit: { ...query(landing), referrer: str(b.referring_site) },
    inStore: b.source_name === "pos",
    details: Object.fromEntries(Object.entries({ shop, landing_page: landing, referring_site: str(b.referring_site), source_name: str(b.source_name) }).filter(([, v]) => v)),
  };
}

function woo(b: In, site: string): Parsed {
  const bill = obj(b.billing);
  const meta = new Map((Array.isArray(b.meta_data) ? b.meta_data : []).map((m) => [str(obj(m).key), str(obj(m).value)]));
  const m = (k: string) => meta.get(`_wc_order_attribution_${k}`) ?? "";
  const refunded = (Array.isArray(b.refunds) ? b.refunds : []).reduce((s: number, r) => s + Math.abs(num(obj(r).total)), 0);
  const st = str(b.status);
  const status: OrderStatus = st === "refunded" ? "refunded" : st === "cancelled" ? "cancelled" : st === "failed" ? "failed"
    : /pending|on-hold|checkout-draft/.test(st) ? "pending" : refunded > 0 ? "partly_refunded" : "paid";
  const entry = m("session_entry");
  return {
    platform: "woocommerce", external_id: str(b.id), order_number: first(b.number, b.id) ? `#${first(b.number, b.id)}` : null,
    name: [str(bill.first_name), str(bill.last_name)].filter(Boolean).join(" ") || null,
    email: str(bill.email).toLowerCase() || null, phone: str(bill.phone) || null,
    total: Math.max(0, num(b.total) - refunded), currency: str(b.currency) || null,
    status, items: itemsText(b.line_items, "name"), ordered_at: when(b.date_created_gmt ? `${str(b.date_created_gmt)}Z` : b.date_created),
    visit: { ...query(entry), utm_source: m("utm_source") || query(entry).utm_source, utm_medium: m("utm_medium") || query(entry).utm_medium, utm_campaign: m("utm_campaign") || query(entry).utm_campaign, referrer: m("referrer") },
    inStore: m("source_type") === "admin" && !m("utm_source"),
    details: Object.fromEntries(Object.entries({ site, landing_page: entry, came_in_as: m("source_type") }).filter(([, v]) => v)),
  };
}

// Any other store, through Zapier / Make: common field names.
function other(b: In): Parsed | null {
  const id = first(b.order_id, b.id, b.order_number, b.number);
  if (!id) return null;
  const st = str(b.status ?? b.financial_status).toLowerCase();
  const status: OrderStatus = /refund/.test(st) ? (/part/.test(st) ? "partly_refunded" : "refunded") : /cancel|void/.test(st) ? "cancelled"
    : /fail/.test(st) ? "failed" : /pending|hold|unpaid/.test(st) ? "pending" : "paid";
  const src = first(b.utm_source, b.source, b.channel);
  return {
    platform: "other", external_id: id, order_number: first(b.order_number, b.number, b.order_id) || null,
    name: first(b.name, b.customer_name, [str(b.first_name), str(b.last_name)].filter(Boolean).join(" ")) || null,
    email: first(b.email, b.customer_email).toLowerCase() || null, phone: first(b.phone, b.customer_phone) || null,
    total: num(first(b.total, b.amount, b.total_price, b.value)), currency: first(b.currency) || null,
    status, items: Array.isArray(b.items) ? itemsText(b.items, "name") : first(b.items, b.products) || null,
    ordered_at: when(b.created_at ?? b.date), visit: { utm_source: src, utm_medium: first(b.utm_medium), utm_campaign: first(b.utm_campaign, b.campaign), referrer: first(b.referrer), gclid: first(b.gclid) },
    inStore: false, details: {},
  };
}

// Which store sent it (by its webhook headers, or the shape of the order) and the order in one shape.
export function parseOrder(body: In, headers: Headers): Parsed | null {
  const shopTopic = headers.get("x-shopify-topic"), wooTopic = headers.get("x-wc-webhook-topic");
  if (shopTopic || (body.line_items && body.financial_status !== undefined)) return shopify(body, headers.get("x-shopify-shop-domain") ?? "");
  if (wooTopic || (body.billing && body.line_items && body.date_created)) return woo(body, headers.get("x-wc-webhook-source") ?? "");
  return other(body);
}

export async function ingestOrder(key: string, body: In, headers: Headers): Promise<{ status: number; message: string }> {
  if (!/^[a-z0-9]{1,3}-[a-z0-9]{6,12}$/.test(key)) return { status: 404, message: "Unknown order address." };
  const { data: c, error } = await db().from("li_clients").select("id, agency_clients(website)").eq("key", key).maybeSingle();
  if (error || !c) return { status: 404, message: "Unknown order address." };
  const client = c as unknown as { id: string; agency_clients: { website: string | null } | null };
  const siteHost = (client.agency_clients?.website ?? "").replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];

  // WooCommerce checks a new webhook with a bare { webhook_id } ping.
  if (body.webhook_id && !body.id) return { status: 200, message: "Order address ready." };
  const shopTopic = headers.get("x-shopify-topic"), wooTopic = headers.get("x-wc-webhook-topic");
  if (shopTopic && !/^orders\//.test(shopTopic)) return { status: 200, message: "Ignored: not an order." };
  if (wooTopic && !/^order\./.test(wooTopic)) return { status: 200, message: "Ignored: not an order." };

  const p = parseOrder(body, headers);
  if (!p || !p.external_id) return { status: 400, message: "Couldn't find an order id. Send order_id, total and email." };

  const { count, error: ce } = await db().from("li_orders").select("id", { count: "exact", head: true }).eq("li_client", client.id).gt("updated_at", new Date(Date.now() - 3_600_000).toISOString());
  if (ce) return { status: 503, message: missing(ce.message) ? "Orders aren't set up in RyzeIQ yet." : ce.message };
  if ((count ?? 0) > 3000) return { status: 429, message: "Too many orders in the last hour." };

  let channel: Channel, label: string, campaign: string | null = null, keyword: string | null = null;
  if (p.inStore) { channel = "other"; label = "In store / manual"; }
  else if (p.platform === "other" && p.visit.utm_source && !p.visit.utm_medium) { channel = channelOf(str(p.visit.utm_source)); label = str(p.visit.utm_source); campaign = str(p.visit.utm_campaign) || null; }
  else ({ channel, label, campaign, keyword } = attribution(p.visit, siteHost));

  // The lead who placed it: same email, or the same phone number (last 9 digits), who came in before the order.
  let leadId: string | null = null;
  const counts = p.status === "paid" || p.status === "pending" || p.status === "partly_refunded";
  if (p.email || p.phone) {
    const cands: { id: string; email: string | null; phone: string | null; status: string; value: number | null; received_at: string; removed_at?: string | null }[] = [];
    if (p.email) { const { data } = await db().from("li_leads").select("id, email, phone, status, value, received_at").eq("li_client", client.id).ilike("email", p.email).limit(10); cands.push(...(data ?? [])); }
    const tail = digits(p.phone ?? "").slice(-9);
    if (tail.length >= 7) {
      const { data } = await db().from("li_leads").select("id, email, phone, status, value, received_at").eq("li_client", client.id).ilike("phone", `%${tail.slice(-4)}%`).limit(50);
      cands.push(...(data ?? []).filter((l) => digits(l.phone ?? "").endsWith(tail)));
    }
    const lead = cands.filter((l) => l.received_at <= p.ordered_at).sort((a, b) => a.received_at.localeCompare(b.received_at))[0];
    if (lead) {
      leadId = lead.id;
      if (counts && lead.status !== "won") {
        const now = new Date().toISOString();
        await db().from("li_leads").update({ status: "won", status_at: now, updated_at: now, ...(lead.value == null ? { value: p.total } : {}) }).eq("id", lead.id);
      }
    }
  }

  const now = new Date().toISOString();
  const { error: e2 } = await db().from("li_orders").upsert({
    li_client: client.id, platform: p.platform, external_id: p.external_id.slice(0, 100), order_number: p.order_number?.slice(0, 40) ?? null,
    name: p.name?.slice(0, 200) ?? null, email: p.email?.slice(0, 200) ?? null, phone: p.phone?.slice(0, 40) ?? null,
    total: p.total, currency: p.currency?.slice(0, 8).toUpperCase() ?? null, status: p.status, items: p.items,
    channel, source_label: label.slice(0, 200), campaign: campaign?.slice(0, 200) ?? null, keyword: keyword?.slice(0, 200) ?? null,
    page: str(p.details.landing_page).slice(0, 500) || null, lead_id: leadId, ordered_at: p.ordered_at, details: p.details, updated_at: now,
  }, { onConflict: "li_client,platform,external_id" });
  if (e2) return { status: 500, message: missing(e2.message) ? "Orders aren't set up in RyzeIQ yet." : e2.message };
  return { status: 200, message: p.status === "test" ? "Test order received." : "Order received." };
}

// A client's orders (newest first, last 13 months), or null before migration 0044 is run.
export async function clientOrders(me: Profile, id: string): Promise<LiOrder[] | null> {
  await getLiClient(me, id);
  const trash = await trashReady();
  const since = new Date(); since.setMonth(since.getMonth() - 13);
  const out: LiOrder[] = [];
  for (let from = 0; from < 20_000; from += 1000) {
    let q = db().from("li_orders").select("id, platform, order_number, name, email, total, currency, status, items, channel, source_label, campaign, lead_id, ordered_at, details, li_leads(received_at)")
      .eq("li_client", id).gte("ordered_at", since.toISOString());
    if (trash) q = q.is("removed_at", null); // not in Trash
    const { data, error } = await q.order("ordered_at", { ascending: false }).range(from, from + 999);
    if (error) { if (missing(error.message)) return null; throw new Error(error.message); }
    out.push(...(data ?? []).map((r) => { const { li_leads, ...o } = r as unknown as LiOrder & { li_leads: { received_at: string } | null }; return { ...o, lead_since: li_leads?.received_at ?? null }; }));
    if (!data || data.length < 1000) break;
  }
  return out;
}

// The newest few orders, for the Overview's Live feed (asked for every 10 seconds).
export async function recentOrders(me: Profile, id: string, n = 10): Promise<LiOrder[]> {
  await getLiClient(me, id);
  let q = db().from("li_orders").select("id, platform, order_number, name, email, total, currency, status, items, channel, source_label, campaign, lead_id, ordered_at, details").eq("li_client", id);
  if (await trashReady()) q = q.is("removed_at", null);
  const { data, error } = await q.order("ordered_at", { ascending: false }).limit(n);
  if (error) return [];
  return (data ?? []).map((o) => ({ ...(o as unknown as LiOrder), lead_since: null }));
}

// For the Sources card: this month's orders, the last one, and the store's name. Call after the
// page has checked the person can see this client.
export async function orderStats(id: string): Promise<{ ready: boolean; month: number; last: string | null; store: string | null; testOnly: boolean }> {
  const start = new Date(); start.setDate(1); start.setHours(0, 0, 0, 0);
  const trash = await trashReady();
  const live = <T extends { is: (c: string, v: null) => T }>(q: T) => (trash ? q.is("removed_at", null) : q); // not in Trash
  const [{ data: last, error }, { count }, { count: real }] = await Promise.all([
    live(db().from("li_orders").select("updated_at, status, details").eq("li_client", id)).order("updated_at", { ascending: false }).limit(1),
    live(db().from("li_orders").select("id", { count: "exact", head: true }).eq("li_client", id).gte("ordered_at", start.toISOString()).in("status", ["paid", "pending", "partly_refunded"])),
    live(db().from("li_orders").select("id", { count: "exact", head: true }).eq("li_client", id).neq("status", "test")),
  ]);
  if (error) return { ready: !missing(error.message), month: 0, last: null, store: null, testOnly: false };
  const l = last?.[0] as { updated_at: string; details: Record<string, string> } | undefined;
  const store = l ? (l.details?.shop || l.details?.site || "").replace(/^https?:\/\//, "").replace(/\/$/, "") || null : null;
  return { ready: true, month: count ?? 0, last: l?.updated_at ?? null, store, testOnly: !!l && !real };
}

// Past orders from a store's export file (Shopify: Orders › Export › CSV), read in the browser and
// sent here in batches. The file doesn't say where buyers came from, so the channel is "Other". An
// order already in RyzeIQ (from the webhooks / Connect store) is left as it is.
export type ImportOrder = {
  platform: "shopify" | "other"; id: string; number?: string; name?: string; email?: string; phone?: string;
  total: number; currency?: string; status?: string; cancelled?: boolean; refunded?: number; items?: string; created: string; source?: string;
};

// "2025-12-01 10:22:33 -0500" (Shopify) → ISO.
function csvDate(s: string) {
  const m = s.trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*(?:([+-])(\d{2}):?(\d{2})|Z|UTC)?$/i);
  const t = m ? Date.parse(`${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}${m[3] ? `${m[3]}${m[4]}:${m[5]}` : "Z"}`) : Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export async function importOrders(me: Profile, id: string, rows: ImportOrder[]): Promise<{ added: number; skipped: number; won: number }> {
  if (me.role !== "owner" && me.role !== "admin") throw new Error("Only owners and admins can upload orders.");
  await getLiClient(me, id);
  if (!Array.isArray(rows) || rows.length > 500) throw new Error("Too many orders in one go.");

  // The client's leads, once, to match buyers by email or phone (last 9 digits).
  const leads: { id: string; email: string | null; phone: string | null; status: string; value: number | null; received_at: string }[] = [];
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await db().from("li_leads").select("id, email, phone, status, value, received_at").eq("li_client", id).range(from, from + 999);
    if (error) throw new Error(error.message);
    leads.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const byEmail = new Map<string, typeof leads>(), byPhone = new Map<string, typeof leads>();
  for (const l of leads) {
    if (l.email) { const k = l.email.toLowerCase(); byEmail.set(k, [...(byEmail.get(k) ?? []), l]); }
    const t = digits(l.phone ?? "").slice(-9);
    if (t.length >= 7) byPhone.set(t, [...(byPhone.get(t) ?? []), l]);
  }

  const now = new Date().toISOString();
  const out: Record<string, unknown>[] = [];
  const winners = new Map<string, number>();
  for (const r of rows) {
    const ext = str(r.id).slice(0, 100), at = csvDate(str(r.created));
    if (!ext || !at) continue;
    const st = str(r.status).toLowerCase(), total = Math.max(0, num(r.total));
    const status: OrderStatus = r.cancelled || /cancel|void/.test(st) ? "cancelled" : /partial/.test(st) && /refund/.test(st) ? "partly_refunded"
      : /refund/.test(st) ? "refunded" : /fail/.test(st) ? "failed" : /pending|authori[sz]ed|unpaid|hold/.test(st) ? "pending"
      : num(r.refunded) > 0 ? (num(r.refunded) >= total ? "refunded" : "partly_refunded") : "paid";
    const email = str(r.email).toLowerCase() || null, phone = str(r.phone) || null;
    const tail = digits(phone ?? "").slice(-9);
    const lead = [...(email ? byEmail.get(email) ?? [] : []), ...(tail.length >= 7 ? byPhone.get(tail) ?? [] : [])]
      .filter((l) => l.received_at <= at).sort((a, b) => a.received_at.localeCompare(b.received_at))[0];
    const counted = status === "paid" || status === "pending" || status === "partly_refunded";
    if (lead && counted && lead.status !== "won" && !winners.has(lead.id)) winners.set(lead.id, lead.value == null ? total : -1);
    const pos = /^pos$/i.test(str(r.source));
    out.push({
      li_client: id, platform: r.platform === "shopify" ? "shopify" : "other", external_id: ext,
      order_number: str(r.number).slice(0, 40) || null, name: str(r.name).slice(0, 200) || null, email: email?.slice(0, 200) ?? null, phone: phone?.slice(0, 40) ?? null,
      total, currency: str(r.currency).slice(0, 8).toUpperCase() || null, status, items: str(r.items).slice(0, 500) || null,
      channel: "other", source_label: pos ? "In store / manual" : "Imported from store export (source unknown)",
      campaign: null, keyword: null, page: null, lead_id: lead?.id ?? null, ordered_at: at,
      details: { imported: "store export", ...(str(r.source) ? { source_name: str(r.source).slice(0, 60) } : {}) }, updated_at: now,
    });
  }
  if (!out.length) return { added: 0, skipped: rows.length, won: 0 };
  const { data, error } = await db().from("li_orders").upsert(out, { onConflict: "li_client,platform,external_id", ignoreDuplicates: true }).select("id");
  if (error) throw new Error(missing(error.message) ? ORDERS_SETUP : error.message);
  for (const [leadId, value] of winners) {
    await db().from("li_leads").update({ status: "won", status_at: now, updated_at: now, ...(value >= 0 ? { value } : {}) }).eq("id", leadId);
  }
  return { added: data?.length ?? 0, skipped: rows.length - (data?.length ?? 0), won: winners.size };
}
