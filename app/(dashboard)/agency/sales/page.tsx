import "../agency.css";
import { redirect } from "next/navigation";
import { teamMembers } from "@/lib/agency";
import { listLeads, salesCurrency } from "@/lib/agency-sales";
import { currentProfile } from "@/lib/users";
import SalesOverview from "../../../components/SalesOverview";
import { guarded } from "@/lib/access-guard";

export const dynamic = "force-dynamic";

async function SalesPage() {
  const me = await currentProfile();
  if (!me) redirect("/login");
  const [{ leads, ready }, team] = await Promise.all([listLeads(me), teamMembers()]);
  const manager = me.role === "owner" || me.role === "admin";

  return (
    <main className="dash ag-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> Agency <span aria-hidden="true">›</span> Sales overview</p>
          <h1>Sales overview</h1>
        </div>
      </header>
      {ready ? (
        <SalesOverview leads={leads} team={team} meId={me.id} isManager={manager} currency={salesCurrency()} />
      ) : (
        <section className="card empty-state empty-error">
          <h2>One setup step</h2>
          <p className="note">Run <code>supabase/migrations/0023_agency_sales.sql</code> in the Supabase SQL editor, then reload this page.</p>
        </section>
      )}
    </main>
  );
}

export default guarded("/agency/sales", SalesPage);
