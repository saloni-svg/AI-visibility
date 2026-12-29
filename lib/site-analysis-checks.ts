import { dataForSeo } from "./dataforseo";
import { runPool } from "./http";

// Helpers that keep the free website analysis honest:
// - groupVariants: close variants Google gives one shared search volume count once.
// - livePositions: re-checks positions on Google the day the report is made (DataForSEO's
//   ranking database can be weeks old).
// - finalCheck: rules every report must pass before it's saved; it fixes what breaks them.

const STOP = new Set(["in", "for", "the", "a", "an", "of", "and", "to", "near", "me", "best", "top", "ads", "advertising", "services", "service", "company", "companies", "firm", "firms", "agency", "agencies"]);
const words = (k: string) => k.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
// The words that carry the meaning, as one key ("digital marketing firms" → "digital marketing").
export const coreKey = (k: string) => [...core(k)].sort().join(" ");
const core = (k: string) => new Set(words(k).filter((w) => !STOP.has(w)).map((w) => w.replace(/s$/, "")));

// Two searches are variants when Google gives them the same volume and they mean the same thing:
// exactly the same words once filler ("in", "agency/agencies", "ads", plurals…) is left out.
export function sameSearch(a: { keyword: string; volume: number | null }, b: { keyword: string; volume: number | null }) {
  if (!a.volume || a.volume !== b.volume) return false;
  const x = core(a.keyword), y = core(b.keyword);
  if (!x.size || !y.size) return false;
  return x.size === y.size && [...x].every((w) => y.has(w));
}

// Keeps the first row of each group (rows come best-first) and lists the others as its variants.
export function groupVariants<T extends { keyword: string; volume: number | null; variants?: string[] }>(rows: T[]): T[] {
  const out: T[] = [];
  for (const r of rows) {
    const lead = out.find((o) => sameSearch(o, r));
    if (lead) lead.variants = [...new Set([...(lead.variants ?? []), r.keyword, ...(r.variants ?? [])])];
    else out.push({ ...r });
  }
  return out;
}

const host = (u: string) => { try { return new URL(u.startsWith("http") ? u : `https://${u}`).hostname.replace(/^www\./, ""); } catch { return u.replace(/^www\./, ""); } };

// Today's Google position (top 20, desktop) and ranking page for each keyword. A keyword whose
// check failed is left out of the map, so the caller keeps what it had.
export async function livePositions(domain: string, keywords: string[], locationCode: number) {
  const out = new Map<string, { position: number | null; url: string | null }>();
  await runPool(keywords, 5, async (keyword) => {
    try {
      const r: any = await dataForSeo("serp/google/organic/live/regular", [{ keyword, location_code: locationCode, language_code: "en", device: "desktop", depth: 20 }], 60_000);
      const items: any[] = r?.tasks?.[0]?.result?.[0]?.items;
      if (!Array.isArray(items)) return;
      const hit = items.find((i) => i.type === "organic" && (host(String(i.domain ?? i.url ?? "")) === domain || host(String(i.domain ?? "")).endsWith(`.${domain}`)));
      out.set(keyword, hit ? { position: Number(hit.rank_group) || null, url: hit.url ?? null } : { position: null, url: null });
    } catch { /* keep the database figure */ }
  });
  return out;
}

type Issue = { code: string; title: string; text: string; severity: "high" | "medium" | "low"; fix: string };
type Report = {
  domain: string;
  issues: Issue[]; pagesChecked: number;
  pageStats?: { healthy: number; issues: number; broken: number; redirected: number; blocked: number };
  mobile: { lcp: number | null; pass: boolean; cls?: number | null; inp?: number | null; tbt?: number | null } | null;
  quickWins: { url: string; keyword: string; position: number; volume: number; variants?: string[] }[];
  gaps: { keyword: string; volume: number; competitor: string; position: number; variants?: string[] }[];
  keywords: { keyword: string; volume: number; position: number | null; variants?: string[] }[];
  rankings?: { rows: { keyword: string; position: number | null; volume: number | null; url: string | null; variants?: string[] }[] } | null;
  ai: { share: number; mentions: number; answers: number } | null;
  checks?: string[];
};

// The rules every report must pass. Anything that breaks one is corrected (or removed) and noted
// in data.checks, so a wrong figure never reaches the client.
export function finalCheck<T extends Report>(d: T): T {
  const notes: string[] = [];
  const onSite = (u: string) => { const h = host(u); return h === d.domain || h.endsWith(`.${d.domain}`); };

  // Mobile: "slow on mobile" only when the check failed, and the text names what failed.
  if (d.mobile?.pass && d.issues.some((i) => i.code === "slow_mobile")) { d.issues = d.issues.filter((i) => i.code !== "slow_mobile"); notes.push("removed slow_mobile on a passing page"); }
  const sm = d.issues.find((i) => i.code === "slow_mobile");
  if (sm && d.mobile?.lcp != null && d.mobile.lcp <= 2500 && /takes [\d.]+s to show/.test(sm.text)) { d.issues = d.issues.filter((i) => i !== sm); notes.push("removed slow_mobile that blamed a passing load time"); }

  // Issues: one per kind, worst first.
  const seen = new Set<string>();
  d.issues = d.issues.filter((i) => (seen.has(i.code) ? (notes.push(`duplicate issue ${i.code}`), false) : (seen.add(i.code), true)));
  const order = { high: 0, medium: 1, low: 2 };
  d.issues.sort((a, b) => order[a.severity] - order[b.severity]);

  // Pages checked: the states add up to the pages checked.
  if (d.pageStats) {
    const sum = Object.values(d.pageStats).reduce((a, b) => a + b, 0);
    if (sum !== d.pagesChecked) { notes.push(`page states ${sum} ≠ pages ${d.pagesChecked}`); d.pagesChecked = sum; }
  }

  // Quick wins: on the site, positions 4–20, one per search (variants grouped).
  const qw = d.quickWins.filter((q) => q.position >= 4 && q.position <= 20 && onSite(q.url));
  if (qw.length !== d.quickWins.length) notes.push(`dropped ${d.quickWins.length - qw.length} quick wins outside 4–20 or off the site`);
  d.quickWins = groupVariants(qw);

  // Gaps: competitor on page 1, a search the site doesn't already show up for.
  const own = new Set([...d.quickWins.map((q) => q.keyword), ...(d.rankings?.rows ?? []).filter((r) => r.position).map((r) => r.keyword), ...d.keywords.filter((k) => k.position).map((k) => k.keyword)].map(coreKey));
  const gp = d.gaps.filter((g) => g.position >= 1 && g.position <= 10 && !own.has(coreKey(g.keyword)));
  if (gp.length !== d.gaps.length) notes.push(`dropped ${d.gaps.length - gp.length} weak gaps`);
  d.gaps = groupVariants(gp);

  d.keywords = groupVariants(d.keywords);
  if (d.rankings) d.rankings.rows = groupVariants(d.rankings.rows.filter((r) => r.position === null || (r.position >= 1 && r.position <= 100)));

  // AI visibility: the share is the mentions out of the answers.
  if (d.ai && d.ai.answers > 0) {
    const share = Math.round((d.ai.mentions / d.ai.answers) * 100);
    if (share !== d.ai.share) { notes.push(`AI share ${d.ai.share} → ${share}`); d.ai.share = share; }
  }

  if (notes.length) console.warn(`analysis ${d.domain}: final check fixed: ${notes.join("; ")}`);
  d.checks = notes;
  return d;
}
