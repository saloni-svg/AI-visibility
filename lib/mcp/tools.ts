import { listBrands, findBrand } from "../brands";
import { COUNTRIES, isCountry, type CountryCode } from "../countries";
import { cleanDomain } from "../domain";
import { buildDomainReport, getDomainReport } from "../domain-overview";
import { buildReport, getReport } from "../keyword-research";
import { hasKeywordCom } from "../keywordcom";
import { loadOverview } from "../overview";
import { loadPositions } from "../positions";
import { loadRankReport } from "../rank-report";
import { loadSeoPage } from "../seo-agent";
import { db } from "../supabase";

// Tools the Claude connector offers. All read RyzeIQ's data; research_keyword and
// get_domain_overview fetch fresh data (DataForSEO credits) only when nothing is saved yet.

type Args = Record<string, unknown>;
type Tool = {
  name: string; title: string; description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  readOnly: boolean;
  run: (args: Args) => Promise<unknown>;
};

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const domainArg = { type: "string", description: "Website domain, e.g. digitalryze.com" };
const countryArg = { type: "string", description: `Country code: ${Object.keys(COUNTRIES).join(", ")}`, enum: Object.keys(COUNTRIES) };

function needDomain(args: Args): string {
  const d = cleanDomain(str(args.domain));
  if (!d) throw new Error("Give a domain, like example.com.");
  return d;
}
async function needBrand(args: Args) {
  const domain = needDomain(args);
  const brand = await findBrand(domain);
  if (!brand) throw new Error(`${domain} isn't tracked in RyzeIQ yet. Use list_brands to see tracked domains, or analyze it in the RyzeIQ app first.`);
  return brand;
}
const country = (v: unknown, fallback: CountryCode = "US"): CountryCode => (isCountry(str(v).toUpperCase()) ? (str(v).toUpperCase() as CountryCode) : fallback);

export const TOOLS: Tool[] = [
  {
    name: "list_brands",
    title: "List tracked brands",
    description: "Lists the brands (websites) tracked in RyzeIQ, with the countries each is checked in. Use this first to find the right domain.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
    run: async () => (await listBrands()).map((b) => ({ name: b.name, domain: b.domain, countries: b.countries })),
  },
  {
    name: "get_visibility_overview",
    title: "AI visibility overview",
    description: "AI visibility of a tracked brand from its latest RyzeIQ check: 0-100 score, mentions, citations and cited pages (with change vs the previous check), share per AI assistant (ChatGPT, Gemini, Perplexity, Google AI Overview) and per country, topics where the brand is and isn't mentioned (with competitors named instead and AI search volume), most-cited websites and pages, and the recommendations.",
    inputSchema: {
      type: "object",
      properties: {
        domain: domainArg,
        country: { type: "string", description: "Country code to filter by, or \"all\" (default)" },
        platform: { type: "string", description: "AI source to filter by: all (default), openai, gemini, perplexity, ai_overview" },
      },
      required: ["domain"],
    },
    readOnly: true,
    run: async (args) => {
      const brand = await needBrand(args);
      const o: any = await loadOverview({ domain: brand.domain!, country: str(args.country) || "all", platform: str(args.platform) || "all" });
      if (o.state !== "ok") return { domain: brand.domain, status: o.state, note: "No completed visibility check yet." };
      const topic = (t: any) => ({ topic: t.name, visibility: t.visibility, mentions: `${t.mentions}/${t.answers}`, brands_named_instead: t.topBrands, ai_search_volume: t.volume?.volume ?? null, intents: t.intents });
      return {
        domain: brand.domain, check: o.run?.label, answers_analysed: o.answers,
        score: o.score, band: o.band, score_note: o.scoreNote,
        metrics: o.metrics, by_ai_source: o.distribution, by_country: o.countries,
        performing_topics: (o.performingTopics ?? []).slice(0, 15).map(topic),
        topic_opportunities: (o.topicOpportunities ?? []).slice(0, 15).map(topic),
        cited_sources: (o.citedSources ?? []).slice(0, 15),
        source_opportunities: (o.sourceOpportunities ?? []).slice(0, 15),
        cited_pages: (o.citedPages ?? []).slice(0, 15),
        recommendations: o.insights,
      };
    },
  },
  {
    name: "get_domain_overview",
    title: "Domain overview (SEO)",
    description: "SEO overview of ANY website in one country: authority score, estimated organic and paid traffic, organic keywords with positions (search volume & CPC from Google Keyword Planner), keywords by intent, 12-month traffic trend, traffic by country, main organic competitors, top pages, paid keywords and ads, backlinks, referring domains and anchors. The 12-month traffic trend and backlink details (anchors, referring domains, backlink history) are included only when they've been loaded on the Domain overview page. Uses the saved result unless refresh is true.",
    inputSchema: {
      type: "object",
      properties: { domain: domainArg, country: countryArg, refresh: { type: "boolean", description: "Fetch fresh data even if a saved result exists (uses DataForSEO credits)" } },
      required: ["domain"],
    },
    readOnly: true,
    run: async (args) => {
      const domain = needDomain(args);
      const cc = country(args.country);
      let { report } = await getDomainReport(domain, cc);
      if (!report || args.refresh === true) report = (await buildDomainReport(domain, cc)).report;
      return { ...report, topKeywords: report.topKeywords.slice(0, 40) };
    },
  },
  {
    name: "research_keyword",
    title: "Keyword research",
    description: "Keyword overview for one keyword in one country: search volume, CPC and 12-month trend (Google Keyword Planner), keyword difficulty, intent, keyword variations and questions, global volume by country, and the top Google results with each page's traffic (page authority, referring domains and backlinks only when already loaded on the Keyword overview page). Uses a saved result when there is one; a new keyword takes 1-3 minutes.",
    inputSchema: {
      type: "object",
      properties: { keyword: { type: "string", description: "The keyword" }, country: countryArg, device: { type: "string", enum: ["desktop", "mobile"], description: "desktop (default) or mobile" } },
      required: ["keyword"],
    },
    readOnly: true,
    run: async (args) => {
      const kw = str(args.keyword);
      if (!kw) throw new Error("Give a keyword.");
      const cc = country(args.country);
      const device = args.device === "mobile" ? "mobile" : "desktop";
      const r = (await getReport(kw, cc, device)) ?? (await buildReport(kw, cc, device));
      return {
        keyword: r.keyword, country: r.country, device: r.device, data_of: r.createdAt, source: r.source,
        volume: r.volume, cpc: r.cpc, currency: r.currency ?? "USD", competitive_density: r.competition, keyword_difficulty: r.kd, intents: r.intents,
        trend: r.trend, global_volume: r.globalVolume, by_country: r.byCountry.slice(0, 10),
        variations: { total: r.variations.total, top: r.variations.items.slice(0, 15) },
        questions: { total: r.questions.total, top: r.questions.items.slice(0, 15) },
        serp_features: r.serp.features,
        top_results: r.serp.rows.slice(0, 20).map((x) => ({ position: x.position, url: x.url, domain: x.domain, title: x.title, page_authority: x.rank, referring_domains: x.refDomains, backlinks: x.backlinks, traffic: x.traffic })),
        ads: r.ads.slice(0, 5), notice: r.notice,
      };
    },
  },
  {
    name: "get_rankings",
    title: "Google rankings",
    description: "Tracked Google rankings for a brand's keywords (from Keyword.com, or RyzeIQ's own position checks): current rank, change over the last day/week/month, best rank, search volume, ranking page, and whether Google's AI Overview cites the site.",
    inputSchema: { type: "object", properties: { domain: domainArg, country: { type: "string", description: "Country code (only for RyzeIQ's own checks)" } }, required: ["domain"] },
    readOnly: true,
    run: async (args) => {
      if (hasKeywordCom()) {
        const r = await loadRankReport(needDomain(args));
        return {
          source: "Keyword.com", last_checked: r.checked, volume_source: r.metricsSource,
          keywords: r.rows.map((x) => ({ keyword: x.keyword, location: x.location, rank: x.rank, change: x.change, best: x.best, volume: x.volume, cpc: x.cpc, url: x.url, ai_overview: x.aiOverview, local_pack: x.localPack })),
        };
      }
      const brand = await needBrand(args);
      const p: any = await loadPositions({ id: brand.id, domain: brand.domain!, countries: brand.countries }, country(args.country, (brand.countries[0] as CountryCode) ?? "US"));
      return { source: "RyzeIQ position checks", summary: p.summary, keywords: (p.rows ?? []).slice(0, 100) };
    },
  },
  {
    name: "get_seo_plan",
    title: "SEO plan",
    description: "The latest 90-day SEO plan from RyzeIQ's SEO agent for a tracked brand: summary, priorities, progress since the previous plan, every action (category, priority, 30/60/90-day timeframe, status, target page or search term, why, steps, expected impact) and the Search Console totals it was based on.",
    inputSchema: { type: "object", properties: { domain: domainArg }, required: ["domain"] },
    readOnly: true,
    run: async (args) => {
      const brand = await needBrand(args);
      const page = await loadSeoPage(brand.id);
      if (!page.plan) return { domain: brand.domain, note: page.running ? "An SEO plan is being written right now." : "No SEO plan yet. Create one on the SEO agent page." };
      const { plan, data, created_at } = page.plan;
      return {
        domain: brand.domain, created: created_at, period: data?.periods ?? null,
        search_console: data?.gsc ? { totals: data.gsc.totals, brand_share: data.gsc.branded } : null,
        summary: plan.summary, priorities: plan.priorities, progress: plan.progress,
        actions: plan.actions.map((a) => ({ title: a.title, category: a.category, priority: a.priority, timeframe_days: a.timeframe, effort: a.effort, status: a.status ?? "todo", target: a.target, why: a.why, steps: a.steps, impact: a.impact, kpi: a.kpi })),
      };
    },
  },
  {
    name: "list_content_drafts",
    title: "Content drafts",
    description: "Content drafts written by RyzeIQ's Content agent for a tracked brand (new pages, page updates, FAQs, structured data) to win AI answers: title, type, target page, the AI questions each targets, why, and status (draft = to do, done = published, dismissed).",
    inputSchema: {
      type: "object",
      properties: {
        domain: domainArg,
        status: { type: "string", enum: ["draft", "done", "dismissed", "all"], description: "Which drafts (default: draft)" },
        include_content: { type: "boolean", description: "Include each draft's full text (default false)" },
      },
      required: ["domain"],
    },
    readOnly: true,
    run: async (args) => {
      const brand = await needBrand(args);
      const status = ["draft", "done", "dismissed", "all"].includes(str(args.status)) ? str(args.status) : "draft";
      let q = db().from("content_drafts").select("title, kind, status, target_url, target_questions, reason, content, created_at").eq("brand_id", brand.id).order("created_at", { ascending: false }).limit(50);
      if (status !== "all") q = q.eq("status", status);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []).map((d) => ({ ...d, content: args.include_content === true ? String(d.content ?? "").slice(0, 6000) : undefined }));
    },
  },
];

export const toolList = () => TOOLS.map((t) => ({
  name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
  annotations: { title: t.title, readOnlyHint: t.readOnly, openWorldHint: false },
}));
