import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Runs before every page: refreshes the Supabase login session and sends
// signed-out visitors to /login. Signed-in visitors skip the login pages.
// /share/ = read-only report links (checked by their signature in app/share/[token]).
const PUBLIC_PATHS = ["/login", "/signup", "/auth/", "/share/"];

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
  if (path.startsWith("/api/leads/in/") || path === "/t.js") return NextResponse.next(); // Lead intelligence: lead addresses and the website snippet (public)
  return null;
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
  } else if (user && (path === "/login" || path === "/signup")) {
    redirectTo = new URL("/", request.url);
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
