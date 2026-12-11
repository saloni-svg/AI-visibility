// Agency › Lead intelligence: labels, types and the sums the pages show. Safe for browser components.

export const CHANNELS = {
  google_ads: { label: "Google Ads", color: "#ff6b2c" },
  meta: { label: "Meta ads", color: "#3b5bdb" },
  seo: { label: "Organic Google", color: "#0e9f9f" },
  website: { label: "Website (direct)", color: "#1f8a4c" },
  social: { label: "Social media", color: "#c2417a" },
  gbp: { label: "Google Business Profile", color: "#d49a00" },
  phone: { label: "Phone calls", color: "#a3332a" },
  referral: { label: "Other websites", color: "#6b7280" },
  manual: { label: "Added by hand", color: "#15171c" },
  other: { label: "Other", color: "#9c6bd6" },
} as const;
export type Channel = keyof typeof CHANNELS;
export const PAID: Channel[] = ["google_ads", "meta"];

// Set by hand on each lead (migration 0032).
export const LI_QUALITY = { qualified: "Qualified", unqualified: "Unqualified" } as const;
export type LiQuality = keyof typeof LI_QUALITY;

export const LI_STATUS = { new: "New", contacted: "Contacted", qualified: "Qualified", won: "Won", lost: "Lost" } as const;
export type LiStatus = keyof typeof LI_STATUS;

export const VIA = { snippet: "Website snippet", ghl: "GoHighLevel", monday: "monday.com", google_ads: "Google Ads", google_ads_form: "Google Ads lead form", google_ads_call: "Google Ads call", callrail: "CallRail", webhook: "Lead address", manual: "Added by hand" } as const;
export type Via = keyof typeof VIA;
export const fromCrm = (l: Pick<LiLead, "via">) => l.via === "ghl" || l.via === "monday";
// Phone calls (Google Ads call details, CallRail, call tracking) vs. online leads (forms, CRM, ads lead forms).
export const isCall = (l: Pick<LiLead, "via" | "channel" | "source_label">) => l.via === "google_ads_call" || l.via === "callrail" || l.channel === "phone" || /^phone call/i.test(l.source_label ?? "");

export type LiLead = {
  id: string; li_client: string; channel: Channel; via: Via; external_id: string | null;
  name: string | null; email: string | null; phone: string | null; message: string | null; source_label: string | null;
  campaign: string | null; keyword: string | null; page: string | null;
  status: LiStatus; stage: string | null; owner: string | null; value: number | null;
  received_at: string; first_reply_at: string | null; status_at: string; updated_at: string;
  details: Record<string, string>;
  quality?: LiQuality | null;
  removed_at?: string | null; // removed by hand: hidden everywhere (migration 0033)
};

export type LiClient = {
  id: string; client_id: string; name: string; website: string | null; services: string[]; team: string[];
  key: string; crm_account: string | null; synced_at: string | null; sync_error: string | null;
  snippet_seen_at: string | null; snippet_host: string | null; created_at: string;
  // Migration 0030 (null before it's run):
  ads_account?: string | null; ads_name?: string | null; gbp_location?: string | null; gbp_name?: string | null;
  callrail?: { company_name: string; webhook: boolean } | null; // the API key never leaves the server
  source_sync?: Partial<Record<"ads" | "gbp" | "callrail", { at: string; error: string | null }>> | null;
};
export type LiDaily = { day: string; calls: number; website_clicks: number; directions: number };
export type LiClientRow = LiClient & { last_lead: string | null; times: string[] }; // times: received_at of each lead

// Which channel a source name means ("Facebook Lead Ad", "google / cpc", "GMB", "Organic search"…).
export function channelOf(text: string | null | undefined): Channel {
  const t = (text ?? "").toLowerCase();
  if (!t.trim()) return "other";
  if (/gmb|google business|business profile|google maps|gbp|google my business/.test(t)) return "gbp";
  if (/gclid|google ?ads|adwords|\bppc\b|google.*(cpc|paid)|(cpc|paid).*google|search ads|performance max|pmax|lsa|local services/.test(t)) return "google_ads";
  if (/facebook|instagram|\bmeta\b|\bfb\b|\big\b|fbclid|lead ad/.test(t)) return /organic|post|page|profile|dm|message/.test(t) && !/ad|paid|cpc|form/.test(t) ? "social" : "meta";
  if (/organic|seo|google search|bing|yahoo|duckduckgo/.test(t)) return "seo";
  if (/linkedin|tiktok|twitter|youtube|pinterest|social/.test(t)) return "social";
  if (/call|phone/.test(t)) return "phone";
  if (/referr|word of mouth|friend|partner/.test(t)) return "referral";
  if (/direct|website|web form|form|site|chat|widget/.test(t)) return "website";
  if (/manual|walk/.test(t)) return "manual";
  return "other";
}

// ---- Periods ----
export const PERIODS = { month: "This month", last_month: "Last month", d90: "Last 90 days", all: "All time" } as const;
export type Period = keyof typeof PERIODS;

export function periodRange(p: Period, now = new Date()): { from: number; to: number; prevFrom: number; prevTo: number; label: string } {
  const y = now.getFullYear(), m = now.getMonth();
  if (p === "month") return { from: +new Date(y, m, 1), to: Infinity, prevFrom: +new Date(y, m - 1, 1), prevTo: +new Date(y, m, 1), label: "last month" };
  if (p === "last_month") return { from: +new Date(y, m - 1, 1), to: +new Date(y, m, 1), prevFrom: +new Date(y, m - 2, 1), prevTo: +new Date(y, m - 1, 1), label: "the month before" };
  if (p === "d90") { const d = 90 * 86_400_000, t = +now; return { from: t - d, to: Infinity, prevFrom: t - 2 * d, prevTo: t - d, label: "the 90 days before" }; }
  return { from: 0, to: Infinity, prevFrom: 0, prevTo: 0, label: "" };
}
export const inRange = (iso: string, from: number, to: number) => { const t = Date.parse(iso); return t >= from && t < to; };

export function change(cur: number, prev: number, label: string): { text: string; tone: "good" | "bad" | "flat" } {
  if (!label) return { text: "", tone: "flat" };
  if (!prev) return { text: cur ? `New this period (none ${label})` : `None ${label} either`, tone: cur ? "good" : "flat" };
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return { text: `Same as ${label}`, tone: "flat" };
  return { text: `${pct > 0 ? "▲" : "▼"} ${Math.abs(pct)}% vs ${label}`, tone: pct > 0 ? "good" : "bad" };
}

export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return s < 10 ? "just now" : `${s} sec ago`;
  const m = Math.round(s / 60); if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24); return d === 1 ? "yesterday" : `${d} days ago`;
}
export function duration(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${Math.max(m, 0)} min`;
  const h = Math.floor(m / 60); if (h < 24) return `${h} h${m % 60 ? ` ${m % 60} min` : ""}`;
  return `${Math.round(h / 24)} days`;
}
