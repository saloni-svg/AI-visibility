import "../agency/agency.css";
import "./reports.css";
import { redirect } from "next/navigation";
import { canAddClients, listClients } from "@/lib/agency";
import { accountLists, guessAccounts, lastFinishedMonth, listReports, loadSettings } from "@/lib/monthly-report";
import { hasWindsor } from "@/lib/windsor";
import { currentProfile } from "@/lib/users";
import MonthlyReports from "../../components/MonthlyReports";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export default async function MonthlyReportsPage() {
  const me = await currentProfile();
  if (!me) redirect("/login");
  const [{ clients }, { settings, ready }, reports, lists] = await Promise.all([
    listClients(), loadSettings(), listReports().catch(() => []),
    hasWindsor() ? accountLists() : Promise.resolve({ ads: [], ga4: [], gsc: [], error: "WINDSOR_API_KEY is not set." }),
  ]);
  const rows = clients.filter((c) => c.status !== "ended").map((c) => {
    const saved = settings.get(c.id);
    const guess = guessAccounts(c, lists);
    return {
      client: { id: c.id, name: c.name, website: c.website },
      settings: saved ?? {
        client_id: c.id, include_ads: !!guess.ads, include_web: !!guess.ga4, include_gsc: false,
        ads_account: guess.ads, ga4_account: guess.ga4, gsc_account: guess.gsc, auto: true,
      },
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
          <p className="subtitle">Choose what goes into each client&apos;s report. Reports are made automatically after each month ends, or now with Generate.</p>
        </div>
      </header>
      {!ready ? (
        <section className="card empty-state empty-error">
          <h2>One setup step</h2>
          <p className="note">Run <code>supabase/migrations/0019_monthly_reports.sql</code> in the Supabase SQL editor, then reload this page.</p>
        </section>
      ) : (
        <MonthlyReports rows={rows} canEdit={canAddClients(me)} defaultMonth={lastFinishedMonth()}
          accounts={{ ads: opt(lists.ads), ga4: opt(lists.ga4), gsc: opt(lists.gsc) }} accountsError={lists.error} />
      )}
    </main>
  );
}
