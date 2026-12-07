// Edits to a client's monthly report (table monthly_report_edits, migration 0026). Safe to use in
// the browser. The generated sections are never changed: the PDF applies these on top.
import type { RecsReport, ReportKind } from "./monthly-report";

export type CustomPage = { id: string; title: string; body: string };
export type ReportEdits = {
  hidden: string[];                    // page ids ("ads:Search Keywords") or whole sections ("ads:*")
  notes: Record<string, string>;       // page id → note shown at the bottom of that page
  recs?: RecsReport;                   // rewritten Observations & Recommendations
  aiInsights?: { title: string; body: string }[]; // rewritten AI visibility recommendations
  custom: CustomPage[];                // extra pages, after the other sections
};
export const NO_EDITS: ReportEdits = { hidden: [], notes: {}, custom: [] };

// The pages of each section, as the PDF titles them (numbers like "- Top 15" left out).
export const PAGES: Record<ReportKind, string[]> = {
  gmb: ["Business Profile Performance", "How Customers Find You", "Google Reviews"],
  gsc: ["Search Performance Overview", "Top Search Queries", "Top Pages"],
  web: ["Performance Overview", "Visitor Sessions", "Page Views", "Traffic Sources", "Event Analysis", "Browser Performance", "Device Performance", "Top 10 Landing Pages"],
  ads: ["Account Performance Overview", "Network Performance", "Impression Share Performance", "Campaign Performance", "Ad Group Performance", "Ad Copy Performance", "Phone Calls", "Search Keywords", "Industry Averages"],
  meta: ["Account Performance Overview", "Campaign Performance"],
  leads: ["Lead Overview", "Lead Sources & Stages"],
  ranks: ["Keyword Ranking Overview", "Keyword Rankings"],
  ai: ["AI Search Visibility", "Topics", "AI Visibility Recommendations"],
  recs: ["Observations & Recommendations"],
};
export const pageId = (kind: ReportKind, title: string) => `${kind}:${title.replace(/ - Top \d+$/, "")}`;
export const sectionHidden = (e: ReportEdits | null | undefined, kind: ReportKind) => !!e?.hidden.includes(`${kind}:*`);

// Whatever was saved, in a safe shape.
export function cleanEdits(raw: unknown): ReportEdits {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<ReportEdits>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const list = (v: unknown, max: number, len: number) => (Array.isArray(v) ? v.map((x) => str(x, len).trim()).filter(Boolean).slice(0, max) : []);
  const out: ReportEdits = {
    hidden: list(r.hidden, 200, 120),
    notes: Object.fromEntries(Object.entries(r.notes && typeof r.notes === "object" ? r.notes : {}).map(([k, v]) => [k.slice(0, 120), str(v, 3000).trim()]).filter(([, v]) => v).slice(0, 200)),
    custom: (Array.isArray(r.custom) ? r.custom : []).slice(0, 20).map((c, i) => ({ id: str(c?.id, 40) || `p${i}`, title: str(c?.title, 160).trim(), body: str(c?.body, 8000).trim() })).filter((c) => c.title || c.body),
  };
  if (r.recs && typeof r.recs === "object") {
    const x = r.recs as RecsReport;
    out.recs = {
      month: str(x.month, 10), summary: str(x.summary, 4000).trim(),
      wins: list(x.wins, 30, 600),
      observations: (Array.isArray(x.observations) ? x.observations : []).slice(0, 40).map((o) => ({ area: str(o?.area, 80).trim(), text: str(o?.text, 1200).trim() })).filter((o) => o.text),
      recommendations: (Array.isArray(x.recommendations) ? x.recommendations : []).slice(0, 30).map((o) => ({
        title: str(o?.title, 200).trim(), why: str(o?.why, 1200).trim(), action: str(o?.action, 1200).trim(),
        priority: (["high", "medium", "low"].includes(o?.priority) ? o.priority : "medium") as "high" | "medium" | "low", area: str(o?.area, 80).trim(),
      })).filter((o) => o.title || o.action),
      nextMonth: list(x.nextMonth, 30, 600),
    };
  }
  if (Array.isArray(r.aiInsights)) out.aiInsights = r.aiInsights.slice(0, 30).map((i) => ({ title: str(i?.title, 200).trim(), body: str(i?.body, 2000).trim() })).filter((i) => i.title || i.body);
  return out;
}
