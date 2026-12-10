import "./agency.css";
import { redirect } from "next/navigation";
import { canAddClients, listClients, teamMembers } from "@/lib/agency";
import { currentProfile } from "@/lib/users";
import AgencyDashboard from "../../components/AgencyDashboard";
import { guarded } from "@/lib/access-guard";

export const dynamic = "force-dynamic";

async function AgencyPage() {
  const me = await currentProfile();
  if (!me) redirect("/login");
  const [{ clients, ready }, team] = await Promise.all([listClients(), teamMembers()]);

  return (
    <main className="dash ag-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> Agency <span aria-hidden="true">›</span> Agency dashboard</p>
          <h1>Agency dashboard</h1>
          <p className="subtitle">Every client in one place: what we do for them, who&apos;s on the team, how the project is going and when the contract runs.</p>
        </div>
      </header>
      {ready ? (
        <AgencyDashboard clients={clients} team={team} meId={me.id} canAdd={canAddClients(me)} />
      ) : (
        <section className="card empty-state empty-error">
          <h2>One setup step</h2>
          <p className="note">Run <code>supabase/migrations/0017_agency_clients.sql</code> in the Supabase SQL editor, then reload this page.</p>
        </section>
      )}
    </main>
  );
}

export default guarded("/agency", AgencyPage);
