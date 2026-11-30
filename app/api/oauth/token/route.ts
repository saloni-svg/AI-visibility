import { ACCESS_TTL, open, pkceOk, REFRESH_TTL, seal, type Code } from "@/lib/mcp/oauth";
import { db } from "@/lib/supabase";

// Token endpoint: swaps a one-time sign-in code (with its PKCE verifier) or a refresh token for an
// access token. Tokens belong to the RyzeIQ user who clicked Allow.
export const dynamic = "force-dynamic";

const fail = (error: string, description: string, status = 400) =>
  Response.json({ error, error_description: description }, { status, headers: { "Cache-Control": "no-store" } });

async function params(req: Request): Promise<URLSearchParams> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const j = await req.json().catch(() => ({}));
    return new URLSearchParams(Object.entries(j).map(([k, v]) => [k, String(v)]));
  }
  return new URLSearchParams(await req.text());
}

async function issue(uid: string, cid: string) {
  const { data } = await db().from("profiles").select("id").eq("id", uid).maybeSingle();
  if (!data) return fail("invalid_grant", "This RyzeIQ user no longer exists.");
  return Response.json({
    access_token: seal("access", { uid, cid }, ACCESS_TTL),
    token_type: "Bearer",
    expires_in: ACCESS_TTL,
    refresh_token: seal("refresh", { uid, cid }, REFRESH_TTL),
    scope: "ryzeiq",
  }, { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } });
}

export async function POST(req: Request) {
  const p = await params(req);
  const grant = p.get("grant_type");
  if (grant === "authorization_code") {
    const code = open<Code>("code", p.get("code"));
    if (!code) return fail("invalid_grant", "The sign-in code is invalid or has expired.");
    if (p.get("client_id") && p.get("client_id") !== code.cid) return fail("invalid_grant", "The code was issued to another client.");
    if (p.get("redirect_uri") && p.get("redirect_uri") !== code.ru) return fail("invalid_grant", "redirect_uri doesn't match.");
    if (!pkceOk(p.get("code_verifier") ?? "", code.cc)) return fail("invalid_grant", "PKCE check failed.");
    return issue(code.uid, code.cid);
  }
  if (grant === "refresh_token") {
    const r = open<{ uid: string; cid: string }>("refresh", p.get("refresh_token"));
    if (!r) return fail("invalid_grant", "The refresh token is invalid or has expired.");
    return issue(r.uid, r.cid);
  }
  return fail("unsupported_grant_type", "Use authorization_code or refresh_token.");
}
