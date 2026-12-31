import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { canOpen, homeFor, type Who } from "./lib/access";

// Role and department per signed-in user, kept for a minute so pages don't wait on the database.
const people = new Map<string, { who: Who; at: number }>();
async function whoIs(id: string): Promise<Who | null> {
  const hit = people.get(id);
  if (hit && Date.now() - hit.at < 60_000) return hit.who;
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const { data } = await createClient(url, key, { auth: { persistSession: false } }).from("profiles").select("role, department").eq("id", id).maybeSingle();
  if (!data) return null;
  const who = { role: data.role as string, department: (data.department as string | null) ?? null };
  if (people.size > 500) people.clear();
  people.set(id, { who, at: Date.now() });
  return who;
}
// Pages that follow department access (lib/access.ts). Not APIs, sign-in, Google sign-in or share links.
const SKIP_ACCESS = ["/api/", "/auth/", "/google/", "/fathom/", "/share/", "/login", "/signup", "/forgot-password", "/reset-password"];

// Where client logins may go (their dashboard, the sign-in link, read-only share links).
const CLIENT_PATHS = ["/client-dashboard", "/auth/", "/share/", "/reset-password"];

// Runs before every page: refreshes the Supabase login session and sends
// signed-out visitors to /login. Signed-in visitors skip the login pages.
// /share/ = read-only report links (checked by their signature in app/share/[token]).
const PUBLIC_PATHS = ["/login", "/signup", "/auth/", "/share/", "/forgot-password", "/reset-password"];

// Claude connector: Claude connects to the site's own address (https://portal.digitalryze.com).
// Its requests to "/" are JSON-RPC POSTs (pages' own form actions carry a Next-Action header and
// are left alone), and it reads the standard sign-in details under /.well-known/. These go to the
// connector's routes; browsers keep getting the normal pages.
function claudeConnector(request: NextRequest): NextResponse | null {
  const path = request.nextUrl.pathname;
  const to = (target: string) => NextResponse.rewrite(new URL(target, request.url));
  if (path === "/") {
    const h = request.headers;
    const json = (h.get("content-type") ?? "").includes("application/json");
    if (request.method === "POST" && json && !h.has("next-action")) return to("/api/mcp");
    if (request.method === "DELETE" && h.has("mcp-session-id")) return to("/api/mcp");
    return null;
  }
  if (path === "/.well-known/oauth-protected-resource" || path.startsWith("/.well-known/oauth-protected-resource/")) return to("/api/oauth/resource");
  if (path === "/.well-known/oauth-authorization-server" || path.startsWith("/.well-known/oauth-authorization-server/") || path === "/.well-known/openid-configuration") return to("/api/oauth/metadata");
  if (path === "/api/mcp" || path.startsWith("/api/oauth/") || path.startsWith("/api/cron/")) return NextResponse.next(); // checked by their own tokens / CRON_SECRET
  if (path === "/api/analysis" || path.startsWith("/api/analysis/")) return NextResponse.next(); // Free website analysis for digitalryze.com: checked by ANALYSIS_API_KEY
  if (path === "/api/shopify/callback") return NextResponse.next(); // Shopify app approval, also by the store owner (checked by sealed state + Shopify's signature)
  if (path.startsWith("/api/leads/in/") || path.startsWith("/api/leads/orders/") || path === "/t.js") return NextResponse.next(); // Lead intelligence: lead and order addresses and the website snippet (public)
  return null;
}

// The portal's address opened in the browser (not a move inside RyzeIQ, such as "+ New analysis").
function openedFresh(request: NextRequest) {
  const h = request.headers;
  return request.method === "GET" && !request.nextUrl.search && h.get("sec-fetch-mode") === "navigate"
    && h.get("sec-fetch-site") !== "same-origin" && !h.has("rsc") && !h.has("next-router-state-tree");
}

export async function proxy(request: NextRequest) {
  const connector = claudeConnector(request);
  if (connector) return connector;

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    // Fail closed: never show the dashboard when login can't be checked.
    return new NextResponse("Add SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY to .env, then restart npm run dev.", {
      status: 500,
    });
  }

  // The page's path, for the dashboard layout's department check (lib/access.ts).
  const forward = () => { const h = new Headers(request.headers); h.set("x-ryzeiq-path", request.nextUrl.pathname); return h; };
  let response = NextResponse.next({ request: { headers: forward() } });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(list, headers) {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request: { headers: forward() } });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
        for (const [k, v] of Object.entries(headers ?? {})) response.headers.set(k, v);
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(p));

  let redirectTo: URL | null = null;
  if (!user && !isPublic) {
    redirectTo = new URL("/login", request.url);
    const target = path + request.nextUrl.search;
    if (target !== "/") redirectTo.searchParams.set("next", target);
  } else if (user && (path === "/login" || path === "/signup" || path === "/start" || (path === "/" && openedFresh(request)))) {
    // Opening the portal (typed address, bookmark, link from elsewhere) or just signed in: start page.
    const who = await whoIs(user.id).catch(() => null);
    const home = who ? homeFor(who) : "/";
    if (path !== "/" || home !== "/") redirectTo = new URL(home, request.url);
  } else if (user && !CLIENT_PATHS.some((p) => path.startsWith(p)) && (await whoIs(user.id).catch(() => null))?.role === "client") {
    // Client logins: only their Client dashboard. Pages send them there; anything else (form
    // actions, APIs, Google/Fathom sign-in) is refused.
    if (request.method !== "GET") return new NextResponse("Not allowed.", { status: 403 });
    redirectTo = new URL("/client-dashboard", request.url);
  } else if (user && request.method === "GET" && !SKIP_ACCESS.some((p) => path.startsWith(p))) {
    // Departments see only their part of RyzeIQ: every page load and in-app move is checked here.
    const who = await whoIs(user.id).catch(() => null);
    if (who && !canOpen(who, path)) redirectTo = new URL(homeFor(who), request.url);
  }
  if (!redirectTo) return response;

  // Keep any refreshed session cookies on the redirect.
  const redirect = NextResponse.redirect(redirectTo);
  for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
  return redirect;
}

export const config = {
  // Everything except Next.js build files and public images/icons (the browser-tab icon must load
  // without signing in).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|.*\\.(?:png|svg|jpg|jpeg|webp|ico)$).*)"],
};
