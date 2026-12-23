// Edits to a client's monthly report (table monthly_report_edits, migration 0026). Safe to use in
// the browser. The generated sections are never changed: the PDF applies these on top.
import type { RecsReport, ReportKind } from "./monthly-report";

export type CustomPage = { id: string; title: string; body: string };
export type ReportEdits = {
  hidden: string[];                    // page ids ("ads:Search Keywords"), whole sections ("ads:*") or parts of a page ("web:Performance Overview#f:Conversions", see itemId)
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
// What's on each page, so single parts can be left out: figures (f), charts and tables (p),
// table columns (c) and table rows (r). Keys are as the PDF names them (currency left out).
export type PageItems = { f?: string[]; p?: string[]; c?: string[]; r?: string[] };
export const ITEM_KIND: Record<keyof PageItems, string> = { f: "Figures", p: "Charts & tables", c: "Table columns", r: "Table rows" };
export const ITEMS: Record<string, PageItems> = {
  "ads:Account Performance Overview": { f: ["Impressions", "Clicks", "CTR (%)", "Cost", "Average CPC", "Conversions", "Conv. rate", "Phone calls"], p: ["Click Performance chart", "Month totals table"], c: ["Clicks", "CTR (%)", "Average CPC", "Impressions", "Average CPM", "Cost", "Conversions"] },
  "ads:Network Performance": { p: ["Chart", "Table"], c: ["Impressions", "Clicks", "CTR (%)", "Cost", "Conversions"] },
  "ads:Impression Share Performance": { p: ["Chart", "Table"], c: ["Search IS", "Display IS"] },
  "ads:Campaign Performance": { p: ["Chart", "Table"], c: ["Impressions", "Clicks", "CTR (%)", "Cost", "Average CPC", "Conversions"] },
  "ads:Ad Group Performance": { c: ["Campaign Name", "Clicks", "Average CPC", "CTR (%)", "Impressions", "Cost", "Conversions"] },
  "ads:Ad Copy Performance": { c: ["Clicks", "Average CPC", "CTR (%)", "Impressions", "Cost", "Conversions", "Campaign Name"] },
  "ads:Phone Calls": { c: ["Call source", "Call Status", "Caller Area Code", "Call Duration (Secs)"] },
  "ads:Search Keywords": { c: ["Clicks", "Average CPC", "CTR (%)", "Impressions", "Cost", "Conversions"] },
  "ads:Industry Averages": { c: ["Search", "Display"], r: ["CPC", "CTR", "CVR"] },
  "web:Performance Overview": { f: ["Sessions", "New users", "Total users", "Engagement rate", "Sessions per user", "Conversions"] },
  "web:Visitor Sessions": { p: ["Chart", "Table"], c: ["Sessions", "Sessions per user"] },
  "web:Page Views": { p: ["Chart", "Table"] },
  "web:Traffic Sources": { p: ["Chart", "Table"] },
  "web:Event Analysis": { p: ["Events table", "Key Event Analysis"] },
  "web:Browser Performance": { p: ["Chart", "Table"], c: ["New users", "Total users", "Sessions", "Bounce rate", "Average session duration"] },
  "web:Device Performance": { p: ["Chart", "Table"] },
  "web:Top 10 Landing Pages": { c: ["Sessions", "New users", "Bounce rate", "Average session duration"] },
  "gsc:Search Performance Overview": { f: ["Clicks", "Impressions", "CTR (%)", "Average position"], p: ["Clicks from Google chart"] },
  "gsc:Top Search Queries": { c: ["Clicks", "Last month", "Impressions", "CTR (%)", "Position"] },
  "gsc:Top Pages": { c: ["Clicks", "Impressions", "CTR (%)", "Position"] },
  "gmb:Business Profile Performance": { f: ["Profile views", "Search views", "Maps views", "Calls", "Website clicks", "Direction requests", "Messages", "Bookings"], p: ["Profile Views chart"] },
  "gmb:How Customers Find You": { p: ["Views table", "Customer Actions"], r: ["Calls", "Website clicks", "Direction requests", "Messages", "Bookings"] },
  "gmb:Google Reviews": { f: ["New reviews this month", "Average rating this month", "Replied to"], p: ["Reviews table"], c: ["Reviewer", "Rating", "Review"] },
  "meta:Account Performance Overview": { f: ["Impressions", "Reach", "Clicks", "CTR (%)", "Amount spent", "Cost per click", "Leads", "Cost per lead"], p: ["Click Performance chart"] },
  "meta:Campaign Performance": { p: ["Campaigns table", "Top Ads"], c: ["Campaign", "Impressions", "Reach", "Clicks", "CTR (%)", "Spent", "Leads", "CPL"] },
  "leads:Lead Overview": { f: ["Leads", "Won", "Conversion rate", "Still open", "Lost", "Open pipeline value", "Won value"], p: ["Leads per Day chart"] },
  "leads:Lead Sources & Stages": { p: ["Sources table", "Where This Month's Leads Are Now"], c: ["% change", "Won", "Leads", "Share"] },
  "ranks:Keyword Ranking Overview": { f: ["Keywords tracked", "In the top 3", "On page 1 (top 10)", "Moved up", "Moved down", "Cited in AI Overview"] },
  "ranks:Keyword Rankings": { c: ["Location", "Rank", "Change", "Best", "Volume", "Ranking page"] },
  "ai:AI Search Visibility": { f: ["AI visibility score", "Mentions", "Citations", "Cited pages"], p: ["AI assistants table"], c: ["Share of mentions", "Answers naming you"] },
  "ai:Topics": { p: ["Where AI recommends you", "Opportunities", "Websites AI Cites Most"] },
  "recs:Observations & Recommendations": { p: ["Summary", "What went well", "Observations", "Recommendations", "Focus for next month"] },
};
// "Average CPC (GBP)" -> "Average CPC"; "CTR (%)" and "Call Duration (Secs)" stay.
export const itemKey = (label: string) => label.replace(/\s*\((?!%\)|Secs\))[^)]*\)$/, "").trim();
export const itemId = (page: string, kind: keyof PageItems, name: string) => `${page}#${kind}:${itemKey(name)}`;

export const pageId = (kind: ReportKind, title: string) => `${kind}:${title.replace(/ - Top \d+$/, "")}`;
export const sectionHidden = (e: ReportEdits | null | undefined, kind: ReportKind) => !!e?.hidden.includes(`${kind}:*`);

// Whatever was saved, in a safe shape.
export function cleanEdits(raw: unknown): ReportEdits {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<ReportEdits>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const list = (v: unknown, max: number, len: number) => (Array.isArray(v) ? v.map((x) => str(x, len).trim()).filter(Boolean).slice(0, max) : []);
  const out: ReportEdits = {
    hidden: list(r.hidden, 600, 200),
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
