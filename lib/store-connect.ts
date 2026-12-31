import { db } from "./supabase";
import type { Profile } from "./users";
import { appUrl } from "./email";
import { getLiClient } from "./lead-intel";
import { ingestOrder } from "./lead-orders";

// Agency › Lead intelligence › Sources › Online store › Connect store. With one key RyzeIQ creates
// the store's order webhooks itself (new orders, and updates for refunds / cancellations) and reads
// the last 60 days of orders. Keys are used once and never saved.

const SHOPIFY_API = "2025-10";
const DAYS = 60;
type In = Record<string, unknown>;
export type StoreInput =
  | { platform: "shopify"; shop: string; token?: string; clientId?: string; clientSecret?: string }
  | { platform: "woocommerce"; site: string; key: string; secret: string };
export type StoreResult = { store: string; webhooks: number; imported: number; note: string | null };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function http(url: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(25_000), cache: "no-store" });
  const text = await res.text();
  let json: unknown = null; try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { ok: res.ok, status: res.status, json: json as In | In[] | null, text, headers: res.headers };
}

// Read orders into the client's order list, a few at a time.
async function importOrders(key: string, orders: In[], headers: Record<string, string>) {
  let n = 0;
  for (let i = 0; i < orders.length; i += 8) {
    const rs = await Promise.all(orders.slice(i, i + 8).map((o) => ingestOrder(key, o, new Headers(headers)).catch(() => ({ status: 500 }))));
    n += rs.filter((r) => r.status < 300).length;
  }
  return n;
}

// ---------- Shopify ----------
export class NeedsApproval extends Error {
  constructor(public shop: string) { super("Shopify approval needed."); }
}

function shopDomain(s: string) {
  const d = s.trim().toLowerCase().replace(/^https?:\/\//, "").split(/[/?#]/)[0].replace(/^admin\.shopify\.com.*/, "");
  if (!d) throw new Error("Enter the store's Shopify address, like aira-euro.myshopify.com.");
  const full = d.includes(".") ? d : `${d}.myshopify.com`;
  if (!full.endsWith(".myshopify.com")) throw new Error("Use the store's .myshopify.com address (Shopify admin → Settings → Domains), not its own domain.");
  return full;
}

async function shopifyToken(shop: string, i: Extract<StoreInput, { platform: "shopify" }>) {
  const t = (i.token ?? "").trim();
  if (t) return t;
  const id = (i.clientId ?? "").trim(), secret = (i.clientSecret ?? "").trim();
  if (!id || !secret) throw new Error("Paste the app's Client ID and Client secret (or an Admin API access token).");
  const r = await http(`https://${shop}/admin/oauth/access_token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }) });
  const tok = (r.json as In | null)?.access_token;
  if (!r.ok || typeof tok !== "string") {
    if (r.status === 404) throw new Error("Shopify couldn't find that store address. Check the .myshopify.com address.");
    // The app belongs to another organization (e.g. the agency's) or isn't installed yet: the store
    // has to approve it in Shopify instead.
    throw new NeedsApproval(shop);
  }
  return tok;
}

async function shopifyGql(shop: string, token: string, query: string, variables: In = {}) {
  const r = await http(`https://${shop}/admin/api/${SHOPIFY_API}/graphql.json`, { method: "POST", headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token }, body: JSON.stringify({ query, variables }) });
  if (r.status === 401 || r.status === 403) throw new Error("Shopify refused the key. It needs the read_orders permission.");
  if (!r.ok) throw new Error(`Shopify answered ${r.status}.`);
  return r.json as { data?: In; errors?: { message: string }[] };
}

async function connectShopify(key: string, address: string, i: Extract<StoreInput, { platform: "shopify" }>): Promise<StoreResult> {
  const shop = shopDomain(i.shop);
  return setUpShopify(key, address, shop, await shopifyToken(shop, i));
}

async function setUpShopify(key: string, address: string, shop: string, token: string): Promise<StoreResult> {
  const me = await shopifyGql(shop, token, "{ shop { name myshopifyDomain } }");
  const name = String((me.data?.shop as In | undefined)?.name ?? shop);

  // The order webhooks. Shopify renamed callbackUrl to uri; try the new name first.
  let webhooks = 0; const problems: string[] = [];
  for (const topic of ["ORDERS_CREATE", "ORDERS_UPDATED"]) {
    let ok = false, msg = "";
    for (const field of ["uri", "callbackUrl"]) {
      const r = await shopifyGql(shop, token, `mutation($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) { webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { webhookSubscription { id } userErrors { message } } }`, { topic, sub: { [field]: address, format: "JSON" } });
      const res = r.data?.webhookSubscriptionCreate as { webhookSubscription: unknown; userErrors: { message: string }[] } | undefined;
      const errs = [...(r.errors ?? []).map((e) => e.message), ...(res?.userErrors ?? []).map((e) => e.message)];
      if (res?.webhookSubscription || errs.some((e) => /already been taken|already exists/i.test(e))) { ok = true; break; }
      msg = errs.join(" ");
      if (!/uri|callbackUrl|InputObject|argument|field/i.test(msg)) break; // not the field name: don't retry
    }
    if (ok) webhooks++; else problems.push(`${topic === "ORDERS_CREATE" ? "new orders" : "order updates"}: ${msg || "Shopify refused"}`);
  }
  if (!webhooks) throw new Error(`Couldn't add the order webhooks in Shopify (${problems.join("; ")}). The app needs the read_orders permission.`);

  // The last 60 days of orders (older ones need Shopify's read_all_orders permission).
  let imported = 0, note: string | null = problems.length ? `Only partly set up: ${problems.join("; ")}.` : null;
  try {
    const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
    let url: string | null = `https://${shop}/admin/api/${SHOPIFY_API}/orders.json?status=any&limit=250&created_at_min=${encodeURIComponent(since)}`;
    const all: In[] = [];
    while (url && all.length < 1000) {
      const r = await http(url, { headers: { "X-Shopify-Access-Token": token } });
      if (!r.ok) throw new Error(`Shopify answered ${r.status}`);
      all.push(...((((r.json as In | null)?.orders) as In[] | undefined) ?? []));
      url = /<([^>]+)>;\s*rel="next"/.exec(r.headers.get("link") ?? "")?.[1] ?? null;
    }
    imported = await importOrders(key, all, { "x-shopify-topic": "orders/create", "x-shopify-shop-domain": shop });
  } catch (e) {
    note = [note, `New orders will come in, but the past orders couldn't be read (${(e as Error).message}).`].filter(Boolean).join(" ");
  }
  return { store: name, webhooks, imported, note };
}

// ---------- WooCommerce ----------
async function connectWoo(key: string, address: string, i: Extract<StoreInput, { platform: "woocommerce" }>): Promise<StoreResult> {
  const raw = i.site.trim().replace(/\/+$/, "");
  if (!raw) throw new Error("Enter the store's website, like aira.com.");
  const site = /^https?:\/\//.test(raw) ? raw.replace(/^http:/, "https:") : `https://${raw}`;
  const ck = i.key.trim(), cs = i.secret.trim();
  if (!/^ck_/.test(ck) || !/^cs_/.test(cs)) throw new Error("Paste the Consumer key (starts ck_) and Consumer secret (starts cs_).");
  const api = (path: string, q: Record<string, string> = {}) => `${site}/wp-json/wc/v3/${path}?${new URLSearchParams({ ...q, consumer_key: ck, consumer_secret: cs })}`;

  const probe = await http(api("orders", { per_page: "1" }));
  if (probe.status === 404) throw new Error("Couldn't find WooCommerce on that website. Check the address (and that WordPress permalinks aren't set to “Plain”).");
  if (probe.status === 401 || probe.status === 403) throw new Error("WooCommerce refused the key. Create it with Read/Write permission.");
  if (!probe.ok) throw new Error(`The store answered ${probe.status}.`);

  const existing = await http(api("webhooks", { per_page: "100" }));
  const have = new Set(Array.isArray(existing.json) ? existing.json.filter((w) => w.delivery_url === address && w.status === "active").map((w) => String(w.topic)) : []);
  let webhooks = 0;
  for (const topic of ["order.created", "order.updated"]) {
    if (have.has(topic)) { webhooks++; continue; }
    const r = await http(api("webhooks"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: `RyzeIQ ${topic}`, topic, delivery_url: address, status: "active" }) });
    if (r.ok) webhooks++;
    else if (r.status === 401 || r.status === 403) throw new Error("The key can read but not add webhooks. Create it with Read/Write permission.");
  }
  if (!webhooks) throw new Error("WooCommerce didn't let RyzeIQ add the order webhooks.");

  let imported = 0, note: string | null = null;
  try {
    const after = new Date(Date.now() - DAYS * 86_400_000).toISOString().slice(0, 19);
    const all: In[] = [];
    for (let page = 1; page <= 10; page++) {
      const r = await http(api("orders", { after, per_page: "100", page: String(page) }));
      if (!r.ok) throw new Error(`the store answered ${r.status}`);
      const list = Array.isArray(r.json) ? r.json : [];
      all.push(...list);
      if (list.length < 100) break;
      await wait(200);
    }
    imported = await importOrders(key, all, { "x-wc-webhook-topic": "order.created", "x-wc-webhook-source": `${site}/` });
  } catch (e) {
    note = `New orders will come in, but the past orders couldn't be read (${(e as Error).message}).`;
  }
  const { data } = await http(`${site}/wp-json`).then((r) => ({ data: r.json as In | null })).catch(() => ({ data: null }));
  return { store: String(data?.name ?? site.replace(/^https:\/\//, "")), webhooks, imported, note };
}

async function orderAddress(me: Profile, id: string) {
  if (me.role !== "owner" && me.role !== "admin") throw new Error("Only owners and admins can connect a store.");
  await getLiClient(me, id);
  const { data, error } = await db().from("li_clients").select("key").eq("id", id).single();
  if (error || !data) throw new Error("This client isn't in Lead intelligence.");
  const { error: te } = await db().from("li_orders").select("id", { head: true, count: "exact" }).limit(1);
  if (te) throw new Error("Run supabase/migrations/0044_li_orders.sql in Supabase first.");
  return { key: data.key as string, address: `${appUrl()}/api/leads/orders/${data.key}` };
}

export const normalShop = shopDomain;

export async function connectStore(me: Profile, id: string, input: StoreInput): Promise<StoreResult> {
  const { key, address } = await orderAddress(me, id);
  return input.platform === "shopify" ? connectShopify(key, address, input) : connectWoo(key, address, input);
}

// After the store approved the app in Shopify (/api/shopify/callback). The approver may be the
// store owner with no RyzeIQ login: the sealed state proves an owner/admin started it.
export async function connectShopifyApproved(id: string, shop: string, token: string): Promise<StoreResult> {
  const { data, error } = await db().from("li_clients").select("key").eq("id", id).single();
  if (error || !data) throw new Error("This client isn't in Lead intelligence any more.");
  const key = data.key as string;
  return setUpShopify(key, `${appUrl()}/api/leads/orders/${key}`, shopDomain(shop), token);
}
