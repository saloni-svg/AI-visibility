// Free estimates made in RyzeIQ, used where DataForSEO has no figure (e.g. countries DataForSEO Labs
// doesn't cover, such as Kuwait). Intent uses DataForSEO's labels so both look the same on screen.

export type Intent = "informational" | "navigational" | "commercial" | "transactional";

const has = (kw: string, words: string[]) => new RegExp(`(^|\\s)(${words.join("|")})(\\s|$)`).test(kw);
// Arabic (Gulf searches): the same signals, matched anywhere in the keyword (Arabic attaches "ال" etc.).
const AR = {
  informational: ["كيف", "ماذا", "لماذا", "متى", "ما هو", "ما هي", "طريقة", "شرح", "معنى", "فوائد", "هل"],
  navigational: ["تسجيل الدخول", "الموقع الرسمي", "رقم", "تواصل", "عنوان"],
  transactional: ["شراء", "اشتري", "سعر", "اسعار", "أسعار", "ارخص", "أرخص", "رخيص", "خصم", "عرض", "عروض", "توصيل", "للبيع", "متجر", "اون لاين", "أونلاين", "اصلي", "أصلي"],
  commercial: ["افضل", "أفضل", "احسن", "أحسن", "مقارنة", "قريب مني", "شركة", "شركات", "محل", "محلات", "وكيل", "مراجعة"],
};
const hasAr = (kw: string, words: string[]) => words.some((w) => kw.includes(w));

const TRANSACTIONAL = ["buy", "order", "price", "prices", "pricing", "cost", "costs", "cheap", "cheapest", "deal", "deals", "discount",
  "coupon", "coupons", "sale", "for sale", "shop", "hire", "rent", "rental", "book", "booking", "quote", "quotes", "delivery", "online"];
const COMMERCIAL = ["best", "top", "review", "reviews", "vs", "versus", "compare", "comparison", "alternative", "alternatives", "near me",
  "company", "companies", "services", "service", "supplier", "suppliers", "manufacturer", "manufacturers", "agency", "agencies",
  "contractor", "contractors", "dealer", "dealers", "provider", "providers", "brands", "exporter", "exporters"];
const INFORMATIONAL = ["how", "what", "why", "when", "where", "who", "which", "guide", "tutorial", "tips", "ideas", "meaning",
  "definition", "define", "examples", "example", "is", "are", "can", "does", "do", "should", "learn", "types", "benefits", "history"];
const NAVIGATIONAL = ["login", "log in", "sign in", "signin", "website", "official", "contact", "phone number", "customer care",
  "address", "opening hours", "app", "careers"];

// From the keyword's wording alone; null when the words give no clear sign.
export function intentFromWords(keyword: string): Intent | null {
  const kw = keyword.toLowerCase().trim();
  if (/[\u0600-\u06FF]/.test(kw)) {
    for (const k of ["informational", "navigational", "transactional", "commercial"] as const) if (hasAr(kw, AR[k])) return k;
  }
  if (has(kw, INFORMATIONAL.slice(0, 6)) || /^(is|are|can|does|do|should) /.test(kw)) return "informational";
  if (has(kw, NAVIGATIONAL)) return "navigational";
  if (has(kw, TRANSACTIONAL)) return "transactional";
  if (has(kw, COMMERCIAL)) return "commercial";
  if (has(kw, INFORMATIONAL)) return "informational";
  return null;
}

// Wording first, then what Google shows for the search: a brand's own site on top = navigational,
// shopping results or a full row of ads = transactional, a local map pack = commercial, question
// boxes and answer boxes = informational.
// Null when the wording is unclear and Google's results aren't available to decide.
// adCompetition (0-1, Google Ads via Keyword Planner): used only when Google's results aren't there;
// many advertisers bidding means people buy after this search.
export function estimateIntent(keyword: string, serp: { features: string[]; ads: number; topDomain?: string | null; adCompetition?: number | null }): Intent | null {
  const fromWords = intentFromWords(keyword);
  if (fromWords) return fromWords;
  if (!serp.features.length && !serp.ads && !serp.topDomain) {
    const c = serp.adCompetition ?? null;
    return c === null ? null : c >= 0.6 ? "transactional" : c >= 0.3 ? "commercial" : null;
  }
  const squashed = keyword.toLowerCase().replace(/[^a-z0-9]/g, "");
  const top = (serp.topDomain ?? "").toLowerCase().replace(/^www\./, "").split(".")[0].replace(/[^a-z0-9]/g, "");
  if (squashed.length >= 3 && top && (top === squashed || (top.includes(squashed) && squashed.length >= 5))) return "navigational";
  const f = new Set(serp.features);
  if (f.has("google_shopping") || f.has("popular_products") || serp.ads >= 3) return "transactional";
  if (f.has("local_pack") || f.has("map")) return "commercial";
  if (f.has("people_also_ask") || f.has("featured_snippet") || f.has("answer_box") || f.has("knowledge_graph")) return "informational";
  return serp.ads > 0 ? "commercial" : "informational";
}

// Big, long-established sites that are hard to outrank.
const BIG = new Set(["wikipedia.org", "amazon.com", "amazon.in", "amazon.ae", "amazon.co.uk", "youtube.com", "facebook.com", "linkedin.com",
  "reddit.com", "quora.com", "instagram.com", "pinterest.com", "yelp.com", "tripadvisor.com", "indeed.com", "glassdoor.com",
  "justdial.com", "indiamart.com", "tradeindia.com", "flipkart.com", "noon.com", "ebay.com", "walmart.com", "apple.com", "microsoft.com",
  "google.com", "forbes.com", "nytimes.com", "bbc.co.uk", "bbc.com", "healthline.com", "webmd.com", "investopedia.com", "hubspot.com",
  "medium.com", "x.com", "twitter.com", "tiktok.com", "trustpilot.com", "checkatrade.com", "bayut.com", "dubizzle.com", "talabat.com"]);
const isBig = (domain: string) => {
  const d = domain.toLowerCase().replace(/^www\./, "");
  return BIG.has(d) || [...BIG].some((b) => d.endsWith(`.${b}`)) || /\.(gov|edu|ac|nic)(\.[a-z]{2})?$/.test(d) || d.startsWith("en.wikipedia");
};

// Rough Easy / Medium / Hard from the sites in Google's top 10: their authority when the Backlinks
// data is there, otherwise how many are big well-known sites or home pages, plus Google's ad
// competition (0-100) as a small extra signal.
export function estimateDifficulty(top10: { domain: string; url: string; rank: number | null }[], adCompetition: number | null): "Easy" | "Medium" | "Hard" | null {
  if (!top10.length) return null;
  const ranks = top10.map((r) => r.rank).filter((r): r is number => r != null);
  if (ranks.length >= 5) {
    const avg = ranks.reduce((a, b) => a + b, 0) / ranks.length;
    return avg < 25 ? "Easy" : avg < 45 ? "Medium" : "Hard";
  }
  const big = top10.filter((r) => isBig(r.domain)).length / top10.length;
  const home = top10.filter((r) => { try { return new URL(r.url).pathname.replace(/\/+$/, "") === ""; } catch { return false; } }).length / top10.length;
  const score = 0.55 * big + 0.3 * home + 0.15 * ((adCompetition ?? 0) / 100);
  return score < 0.2 ? "Easy" : score < 0.4 ? "Medium" : "Hard";
}
