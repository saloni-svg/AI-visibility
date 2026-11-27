import { requireEnv } from "./env";
import { postJson } from "./http";

// Since Nov 2026 DataForSEO's live Google results often give Google's encrypted redirect links
// (https://google.com/goto?url=…) instead of the page address, with domain "google.com".
// - fixSerpLinks(): puts back the real website and an approximate address from each result's
//   breadcrumb ("https://en.wikipedia.org › wiki › Reading"). Instant, no extra requests; enough for
//   rank tracking, which only needs the website.
// - resolveSerpUrls(): exact addresses through DataForSEO's free goto_url_converter. Google slows
//   this down per results page (~1-2 s per link), so it's only used where exact pages matter.

export const isGoto = (u: unknown) => typeof u === "string" && /^https?:\/\/(www\.)?google\.[a-z.]+\/(goto|url)\?/i.test(u);

// "https://en.wikipedia.org › wiki › Reading" -> https://en.wikipedia.org/wiki/Reading
// "https://www.youtube.com · Apr 23, 2026" -> https://www.youtube.com
// Shortened parts ("the-importance-of-…") are dropped, so the address may be a parent page.
export function breadcrumbUrl(breadcrumb: unknown): string | null {
  if (typeof breadcrumb !== "string" || !breadcrumb.trim()) return null;
  const parts = breadcrumb.split(/\s+[·•]\s+/)[0].split("›").map((p) => p.trim()).filter(Boolean);
  let host = (parts.shift() ?? "").split(/\s/)[0];
  if (!/^https?:\/\//.test(host)) host = `https://${host}`;
  try {
    const u = new URL(host);
    if (!u.hostname.includes(".") || /^(www\.)?google\.[a-z.]+$/.test(u.hostname)) return null;
    const path = parts.filter((p) => !/\.\.\.|…/.test(p) && !/\s/.test(p)).map(encodeURIComponent).join("/");
    return `${u.origin}${path ? `/${path}` : ""}`;
  } catch {
    return null;
  }
}

// Video and social results show "370+ views · 2 years ago" as breadcrumb and the platform in the
// website name ("YouTube · Channel"); well-known platforms map to their site.
const PLATFORMS: Record<string, string> = {
  youtube: "www.youtube.com", tiktok: "www.tiktok.com", facebook: "www.facebook.com", instagram: "www.instagram.com",
  linkedin: "www.linkedin.com", reddit: "www.reddit.com", x: "x.com", twitter: "x.com", vimeo: "vimeo.com",
  pinterest: "www.pinterest.com", quora: "www.quora.com", wikipedia: "en.wikipedia.org", amazon: "www.amazon.com",
  "amazon.com": "www.amazon.com", medium: "medium.com", dailymotion: "www.dailymotion.com", threads: "www.threads.net",
};
function platformUrl(websiteName: unknown): string | null {
  if (typeof websiteName !== "string") return null;
  const host = PLATFORMS[websiteName.split(/\s+[·•]\s+/)[0].trim().toLowerCase()];
  return host ? `https://${host}` : null;
}

// Drops Google's click-tracking parameter (?srsltid=…) from a result address.
export function cleanResultUrl(url: string): string {
  try {
    const u = new URL(url);
    u.searchParams.delete("srsltid");
    return u.toString().replace(/\?$/, "");
  } catch {
    return url;
  }
}

// Fixes every result in a DataForSEO SERP response in place (including results nested in groups).
export function fixSerpLinks(raw: any) {
  const fix = (item: any) => {
    if (!item || typeof item !== "object") return;
    if (isGoto(item.url)) {
      item.goto_url = item.url;
      const approx = breadcrumbUrl(item.breadcrumb) ?? platformUrl(item.website_name);
      if (approx) {
        item.url = approx;
        item.domain = new URL(approx).hostname;
        item.url_approx = true;
      }
    }
    if (Array.isArray(item.items)) item.items.forEach(fix);
  };
  for (const task of raw?.tasks ?? []) for (const res of task?.result ?? []) (res?.items ?? []).forEach(fix);
  return raw;
}

// Exact addresses for results that still hold a goto link: small batches (big ones fail), several
// at a time, stopping at the time limit. Results it can't resolve keep the breadcrumb address.
export async function resolveSerpUrls(items: any[], { limitMs = 60_000, batchSize = 4, parallel = 8 } = {}) {
  const todo = items.filter((i) => i?.goto_url && (i.url_approx || isGoto(i.url)));
  if (!todo.length) return;
  const auth = Buffer.from(`${requireEnv("DATAFORSEO_LOGIN")}:${requireEnv("DATAFORSEO_PASSWORD")}`).toString("base64");
  const batches: any[][] = [];
  for (let i = 0; i < todo.length; i += batchSize) batches.push(todo.slice(i, i + batchSize));
  const deadline = Date.now() + limitMs;
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(parallel, batches.length) }, async () => {
    while (next < batches.length && Date.now() < deadline) {
      const batch = batches[next++];
      const res: any = await postJson("https://api.dataforseo.com/v3/appendix/goto_url_converter", { Authorization: `Basic ${auth}` },
        [{ goto_urls: batch.map((i) => i.goto_url) }], 1, Math.max(5_000, deadline - Date.now())).catch(() => null);
      const found = new Map<string, string>();
      for (const row of res?.tasks?.[0]?.result ?? []) {
        if (row?.goto && typeof row.url === "string" && /^https?:\/\//.test(row.url) && !isGoto(row.url)) found.set(row.goto, row.url);
      }
      for (const item of batch) {
        const exact = found.get(item.goto_url);
        if (exact) {
          item.url = exact;
          item.domain = new URL(exact).hostname;
          item.url_approx = false;
        }
      }
    }
  }));
}
