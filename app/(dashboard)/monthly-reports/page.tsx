import "../agency/agency.css";
import "./reports.css";
import { redirect } from "next/navigation";
import { canAddClients, clientsFor, listClients, onlyMine } from "@/lib/agency";
import { accountLists, guessAccounts, lastFinishedMonth, listReports, loadSettings, type ReportSettings } from "@/lib/monthly-report";
import { hasWindsor } from "@/lib/windsor";
import { currentProfile } from "@/lib/users";
import { leadConnections } from "@/lib/lead-sources";
import MonthlyReports from "../../components/MonthlyReports";
import { guarded } from "@/lib/access-guard";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function MonthlyReportsPage({ searchParams }: { searchParams: Promise<{ gbp?: string; gbp_error?: string }> }) {
  const sp = await searchParams;
  const me = await currentProfile();
  if (!me) redirect("/login");
  const [{ clients: all }, { settings, ready }, reports, lists] = await Promise.all([
    listClients(), loadSettings(), listReports().catch(() => []),
    accountLists(hasWindsor()),
  ]);
  const clients = onlyMine(me) ? clientsFor(me, all) : all; // account managers: their own clients
  const leadConns = await leadConnections().catch(() => []);
  const rows = clients.filter((c) => c.status !== "ended").map((c) => {
    const saved = settings.get(c.id);
    const guess = guessAccounts(c, lists);
    return {
      client: { id: c.id, name: c.name, website: c.website },
      // Defaults: data sources with a matching account on, the rest off; saved settings win.
      settings: {
        client_id: c.id, auto: true,
        include_gmb: !!guess.gmb, include_gsc: !!guess.gsc, include_web: !!guess.ga4, include_ads: !!guess.ads, include_meta: !!guess.meta,
        include_ranks: false, include_recs: false, include_ai: false, include_leads: !!guess.leads,
        gmb_account: guess.gmb, gsc_account: guess.gsc, ga4_account: guess.ga4, ads_account: guess.ads, meta_account: guess.meta, leads_account: guess.leads,
        ...(saved ? Object.fromEntries(Object.entries(saved).filter(([, v]) => v !== undefined)) : {}),
      } as ReportSettings,
      saved: !!saved,
      reports: reports.filter((r) => r.client_id === c.id),
    };
  });
  const opt = (l: { id: string; name: string }[]) => l.map((a) => ({ id: a.id, name: a.name }));

  return (
    <main className="dash ag-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> Agency <span aria-hidden="true">›</span> Monthly reports</p>
          <h1>Monthly reports</h1>
          <p className="subtitle">Choose the sections of each client&apos;s report. Reports are made automatically after each month ends, or now with Generate now.</p>
        </div>
      </header>
      {!ready ? (
        <section className="card empty-state empty-error">
          <h2>One setup step</h2>
          <p className="note">Run <code>supabase/migrations/0019_monthly_reports.sql</code> in the Supabase SQL editor, then reload this page.</p>
        </section>
      ) : (
        <MonthlyReports rows={rows} canEdit={canAddClients(me) || onlyMine(me)} canConnect={canAddClients(me)} defaultMonth={lastFinishedMonth()}
          accounts={{ ads: opt(lists.ads), ga4: opt(lists.ga4), gsc: opt(lists.gsc), gmb: opt(lists.gmb), meta: opt(lists.meta), leads: opt(lists.leads) }} accountsError={lists.error}
          gbp={{ ...lists.gbp, just: sp.gbp === "connected", flash: sp.gbp_error ?? null }}
          leads={{ connections: leadConns, error: lists.leadsError }} />
      )}
    </main>
  );
}

export default guarded("/monthly-reports", MonthlyReportsPage);
