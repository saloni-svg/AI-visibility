import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { appUrl } from "./email";

// Shopify "Install app" approval (OAuth authorization code grant), for stores the agency only has
// collaborator access to. DigitalRyze's own app (Dev Dashboard, custom distribution to the store)
// gives a Client ID and secret; the store owner or a collaborator approves it in Shopify, and
// Shopify sends them back to /api/shopify/callback with a one-time code. While they're away, the
// app's details travel sealed (encrypted) inside Shopify's `state` value: nothing is saved. That
// also lets the agency send the approval link to the store owner, who needs no RyzeIQ login.

export const SHOPIFY_REDIRECT = () => `${appUrl()}/api/shopify/callback`;
export type Pending = { clientId: string; secret: string; shop: string; li: string; state: string; at: number };

const key = () => createHash("sha256").update(`shopify-oauth:${process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.ANALYSIS_API_KEY ?? ""}`).digest();

export function seal(p: Pending): string {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(p), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}

export const LINK_DAYS = 7;

export function unseal(s: string | null | undefined, maxAge = LINK_DAYS * 86_400_000): Pending | null {
  if (!s) return null;
  try {
    const b = Buffer.from(s, "base64url"), d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    const p = JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8")) as Pending;
    return p && typeof p.shop === "string" && Date.now() - p.at < maxAge ? p : null;
  } catch { return null; }
}

export function authorizeUrl(p: Pending) {
  return `https://${p.shop}/admin/oauth/authorize?${new URLSearchParams({ client_id: p.clientId, scope: "read_orders", redirect_uri: SHOPIFY_REDIRECT(), state: seal(p) })}`;
}

// Shopify signs the callback's query with the app's secret.
export function validHmac(params: URLSearchParams, secret: string) {
  const given = params.get("hmac") ?? "";
  const msg = [...params.entries()].filter(([k]) => k !== "hmac" && k !== "signature").sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("&");
  const want = createHmac("sha256", secret).update(msg).digest("hex");
  return given.length === want.length && timingSafeEqual(Buffer.from(given), Buffer.from(want));
}

export async function exchangeCode(p: Pending, code: string): Promise<string> {
  // Newer Shopify apps must ask for an expiring token; older ones don't know the field.
  for (const extra of [{ expiring: "1" }, {}] as Record<string, string>[]) {
    const res = await fetch(`https://${p.shop}/admin/oauth/access_token`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(20_000),
      body: new URLSearchParams({ client_id: p.clientId, client_secret: p.secret, code, ...extra }),
    }).catch(() => null);
    const j = res ? await res.json().catch(() => null) as { access_token?: string } | null : null;
    if (res?.ok && j?.access_token) return j.access_token;
  }
  throw new Error("Shopify didn't hand over access. Try Connect store again.");
}
