import "../agency.css";
import { redirect } from "next/navigation";
import { canAddClients, clientsFor, listClients, teamMembers } from "@/lib/agency";
import { currentProfile } from "@/lib/users";
import AgencyDashboard from "../../../components/AgencyDashboard";
import { guarded } from "@/lib/access-guard";

export const dynamic = "force-dynamic";

// Account managers: the Agency dashboard, for only the clients chosen for them on the Users page.
// Owners and admins: every client.
async function ClientOverviewPage() {
  const me = await currentProfile();
  if (!me) redirect("/login");
  const [{ clients, ready }, team] = await Promise.all([listClients(), teamMembers()]);
  const mine = clientsFor(me, clients);

  return (
    <main className="dash ag-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> Agency <span aria-hidden="true">›</span> Client overview</p>
          <h1>Client overview</h1>
          <p className="subtitle">{me.role === "account_manager" ? "Your clients" : "Every client"} in one place: what we do for them, who&apos;s on the team, how the project is going and when the contract runs.</p>
        </div>
      </header>
      {!ready ? (
        <section className="card empty-state empty-error">
          <h2>One setup step</h2>
          <p className="note">Run <code>supabase/migrations/0017_agency_clients.sql</code> in the Supabase SQL editor, then reload this page.</p>
        </section>
      ) : mine.length ? (
        <AgencyDashboard clients={mine} team={team} meId={me.id} canAdd={canAddClients(me)} editIds={mine.map((c) => c.id)} />
      ) : (
        <section className="card empty-state">
          <h2>No clients yet</h2>
          <p className="note">{me.role === "account_manager" ? <>An owner or admin chooses your clients on the Users page (Profile › Users). They&apos;ll show up here.</> : <>Add clients on the Agency dashboard. Account managers see only the clients you choose for them in Profile › Users.</>}</p>
        </section>
      )}
    </main>
  );
}

export default guarded("/agency/clients", ClientOverviewPage);
