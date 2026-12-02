import { listClients } from "@/lib/agency";
import { generateReports, lastFinishedMonth, loadSettings, type ReportKind } from "@/lib/monthly-report";
import { db } from "@/lib/supabase";

// Runs daily (vercel.json). Makes last month's reports for every client with automatic reports
// on, skipping ones already made, so the 1st of the month does the work and later days only
// retry what failed or didn't fit in time. Vercel sends "Authorization: Bearer <CRON_SECRET>".
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  const started = Date.now();
  const month = lastFinishedMonth();
  const [{ clients }, { settings, ready }] = await Promise.all([listClients(), loadSettings()]);
  if (!ready) return Response.json({ ok: false, error: "Run migration 0019_monthly_reports.sql" });
  const { data: done } = await db().from("monthly_reports").select("client_id, kind").eq("month", month);
  const have = new Set((done ?? []).map((d) => `${d.client_id}|${d.kind}`));
  const log: Record<string, unknown>[] = [];
  for (const c of clients) {
    if (Date.now() - started > 220_000) { log.push({ stopped: "time limit; continues tomorrow" }); break; }
    const s = settings.get(c.id);
    if (!s?.auto || c.status === "ended") continue;
    const todo = (["ads", "web", "gsc"] as ReportKind[]).filter((k) => s[`include_${k}`] && !have.has(`${c.id}|${k}`));
    if (!todo.length) continue;
    const r = await generateReports(s, month, todo);
    log.push({ client: c.name, ...r });
  }
  return Response.json({ ok: true, month, log });
}
