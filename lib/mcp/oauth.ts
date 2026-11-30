import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { requireEnv } from "../env";

// Sign-in for the Claude connector (OAuth 2.1 with PKCE, as Claude's custom connectors expect).
// Nothing is stored: client ids, one-time codes and access/refresh tokens are signed with a server
// secret (like share links) and carry their own expiry. Removing a user from RyzeIQ blocks their
// tokens, because every request checks that the user still exists.

const secret = () => createHmac("sha256", process.env.MCP_SECRET || process.env.SHARE_SECRET || requireEnv("SUPABASE_SERVICE_ROLE_KEY")).update("ryzeiq-mcp-v1").digest();
const sig = (body: string) => createHmac("sha256", secret()).update(body).digest("base64url");

type Kind = "client" | "code" | "access" | "refresh";

export function seal(kind: Kind, data: Record<string, unknown>, ttlSeconds: number | null): string {
  const body = Buffer.from(JSON.stringify({ ...data, t: kind, e: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null })).toString("base64url");
  return `${body}.${sig(`${kind}.${body}`)}`;
}

export function open<T extends Record<string, unknown>>(kind: Kind, token: string | null | undefined): T | null {
  if (!token) return null;
  const [body, s] = token.split(".");
  if (!body || !s) return null;
  const want = Buffer.from(sig(`${kind}.${body}`));
  const got = Buffer.from(s);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString());
    if (data.t !== kind || (data.e && Date.now() > data.e)) return null;
    return data as T;
  } catch {
    return null;
  }
}

export const ACCESS_TTL = 60 * 60;           // 1 hour
export const REFRESH_TTL = 30 * 24 * 60 * 60; // 30 days
export const CODE_TTL = 5 * 60;              // 5 minutes

// Where Claude may send people back after they allow access: Claude itself, or a local app on
// this computer (Claude Code, MCP Inspector). Anything else is refused.
export function allowedRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    if (u.protocol === "https:" && /(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/.test(u.hostname)) return true;
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

export const pkceOk = (verifier: string, challenge: string) =>
  !!verifier && createHash("sha256").update(verifier).digest("base64url") === challenge;

export type Client = { redirect_uris: string[]; name: string };
export type Code = { uid: string; cid: string; ru: string; cc: string; scope: string };
export type Access = { uid: string; cid: string };

// The public address of the site, as Claude sees it (https://portal.digitalryze.com).
export function originOf(req: Request): string {
  const h = req.headers;
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? new URL(req.url).host;
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto.split(",")[0]}://${host.split(",")[0]}`;
}
