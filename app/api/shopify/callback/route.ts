import { NextResponse } from "next/server";
import { currentProfile } from "@/lib/users";
import { connectShopifyApproved } from "@/lib/store-connect";
import { exchangeCode, unseal, validHmac } from "@/lib/shopify-oauth";

// Shopify sends the approver back here after they approve RyzeIQ's app for the store (Lead
// intelligence › Sources › Online store › Connect store). The approver may be someone at RyzeIQ or
// the store owner (sent the approval link), who has no RyzeIQ login. Swaps the one-time code for
// access, sets up the order webhooks and reads recent orders. Public: the sealed `state` and
// Shopify's signature are the check.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(ok: boolean, title: string, text: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f5f2;font-family:Inter,system-ui,-apple-system,Segoe UI,sans-serif;color:#1d1d1f}
.box{max-width:440px;margin:24px;padding:32px;background:#fff;border:1px solid #e6e3dc;border-radius:16px;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.06)}
.tick{width:52px;height:52px;margin:0 auto 14px;border-radius:50%;display:grid;place-items:center;font-size:26px;color:#fff;background:${ok ? "#1f9d55" : "#b42318"}}
h1{font-size:21px;margin:0 0 8px}p{margin:0;color:#55534e;line-height:1.55;font-size:15px}</style></head>
<body><div class="box"><div class="tick">${ok ? "✓" : "!"}</div><h1>${esc(title)}</h1><p>${esc(text)}</p></div></body></html>`;
  return new NextResponse(html, { status: ok ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function GET(req: Request) {
  const url = new URL(req.url), q = url.searchParams;
  const p = unseal(q.get("state"));
  const me = await currentProfile().catch(() => null);
  const done = (ok: boolean, msg: string) => {
    if (me && p) return NextResponse.redirect(new URL(`/agency/leads/${p.li}/sources?${ok ? "store" : "store_error"}=${encodeURIComponent(msg)}`, url.origin));
    return ok ? page(true, "Store connected", `${msg} You can close this page.`) : page(false, "Couldn't connect the store", msg);
  };
  if (!p) return done(false, "This approval link has expired. Ask DigitalRyze for a new one.");
  if (q.get("shop") !== p.shop || !validHmac(q, p.secret)) return done(false, "Shopify's answer didn't check out. Try the approval link again.");
  if (q.get("error") || !q.get("code")) return done(false, "The app wasn't approved in Shopify.");
  try {
    const token = await exchangeCode(p, q.get("code")!);
    const r = await connectShopifyApproved(p.li, p.shop, token);
    return done(true, me
      ? `Connected ${r.store}. ${r.imported} order${r.imported === 1 ? "" : "s"} from the last 60 days read in; new orders show up as they're placed.${r.note ? ` ${r.note}` : ""}`
      : `Thank you! ${r.store} is now connected to DigitalRyze, read-only access to orders.`);
  } catch (e) {
    return done(false, (e as Error).message);
  }
}
