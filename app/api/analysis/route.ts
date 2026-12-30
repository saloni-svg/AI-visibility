import { after, NextResponse } from "next/server";
import { authorised, createAnalysis, runAnalysis } from "@/lib/site-analysis";
import { addWebsiteLead } from "@/lib/website-leads";

// Free website analysis for digitalryze.com (its own Vercel project). Starts a report:
//   POST /api/analysis  Authorization: Bearer <ANALYSIS_API_KEY>
//   { domain, name?, email?, phone?, budget?, notes?, country?, callback? }  →  { id, ready }
// The report is built in the background (1–3 minutes); "callback" (an https address on the website)
// is called with { id } 10 minutes after the request (see sendDueEmails), and it emails the report. Read it with GET /api/analysis/<id>.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  if (!authorised(req)) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body.domain !== "string") return NextResponse.json({ error: "Send a website as \"domain\"." }, { status: 400 });
  try {
    const { id, ready } = await createAnalysis({ domain: body.domain, name: body.name, email: body.email, phone: body.phone, budget: body.budget, country: body.country, source: "website" });
    const callback = typeof body.callback === "string" ? body.callback : null;
    after(() => runAnalysis(id, callback));
    // A new lead in Sales overview, and an email to the owner. The report lives on the website
    // that sent the request (its /report/<id> page, next to the callback).
    let report: string | null = null;
    try { if (callback) report = callback.replace(/\/api\/done\/?$/, `/report/${id}`); } catch {}
    after(() => addWebsiteLead({ domain: body.domain, name: body.name, email: body.email, phone: body.phone, budget: body.budget, notes: typeof body.notes === "string" ? body.notes.slice(0, 1000) : null, report }).catch((e) => console.error("website lead:", e)));
    return NextResponse.json({ id, ready });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
