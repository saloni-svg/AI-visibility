import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { currentProfile } from "@/lib/users";
import { connectShopifyApproved } from "@/lib/store-connect";
import { SHOPIFY_COOKIE, exchangeCode, unseal, validHmac } from "@/lib/shopify-oauth";

// Shopify sends the person back here after they approve RyzeIQ's app for the store (Lead
// intelligence › Sources › Online store › Connect store). Swaps the one-time code for access, sets
// up the order webhooks, reads recent orders, and returns to the client's Sources page.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request) {
  const url = new URL(req.url), q = url.searchParams;
  const jar = await cookies();
  const p = unseal(jar.get(SHOPIFY_COOKIE)?.value);
  jar.delete({ name: SHOPIFY_COOKIE, path: "/api/shopify" });
  const back = (li: string | null, k: "store" | "store_error", msg: string) =>
    NextResponse.redirect(new URL(li ? `/agency/leads/${li}/sources?${k}=${encodeURIComponent(msg)}` : "/agency/leads", url.origin));
  if (!p) return back(null, "store_error", "The Shopify approval took too long. Try Connect store again.");
  if (q.get("state") !== p.state || q.get("shop") !== p.shop || !validHmac(q, p.secret)) return back(p.li, "store_error", "Shopify's answer didn't check out. Try Connect store again.");
  if (q.get("error")) return back(p.li, "store_error", "The app wasn't approved in Shopify.");
  const me = await currentProfile();
  if (!me) return NextResponse.redirect(new URL("/login", url.origin));
  try {
    const token = await exchangeCode(p, q.get("code") ?? "");
    const r = await connectShopifyApproved(me, p.li, p.shop, token);
    return back(p.li, "store", `Connected ${r.store}. ${r.imported} order${r.imported === 1 ? "" : "s"} from the last 60 days read in; new orders show up as they're placed.${r.note ? ` ${r.note}` : ""}`);
  } catch (e) {
    return back(p.li, "store_error", (e as Error).message);
  }
}
