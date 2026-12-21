import "../agency.css";
import { redirect } from "next/navigation";
import { canAddClients, canShareClient, clientsFor, listClients, shareTargets, teamMembers } from "@/lib/agency";
import { currentProfile } from "@/lib/users";
import AgencyDashboard from "../../../components/AgencyDashboard";
import { guarded } from "@/lib/access-guard";

export const dynamic = "force-dynamic";

// The Agency dashboard for only my clients: ticked for me in Profile › Users, or I'm on their team.
async function ClientOverviewPage() {
  const me = await currentProfile();
  if (!me) redirect("/login");
  const viewOnly = me.role === "user";
  const [{ clients, ready }, team, targets] = await Promise.all([listClients(), teamMembers(), viewOnly ? Promise.resolve([]) : shareTargets()]);
  const mine = clientsFor(me, clients);
  const shareIds = mine.filter((c) => canShareClient(me, c)).map((c) => c.id);

  return (
    <main className="dash ag-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> Agency <span aria-hidden="true">›</span> Client overview</p>
          <h1>Client overview</h1>
          <p className="subtitle">Your clients in one place: what we do for them, who&apos;s on the team, how the project is going and when the contract runs.</p>
        </div>
      </header>
      {!ready ? (
        <section className="card empty-state empty-error">
          <h2>One setup step</h2>
          <p className="note">Run <code>supabase/migrations/0017_agency_clients.sql</code> in the Supabase SQL editor, then reload this page.</p>
        </section>
      ) : mine.length ? (
        <AgencyDashboard clients={mine} team={team} meId={me.id} canAdd={canAddClients(me)} editIds={viewOnly ? [] : mine.map((c) => c.id)} mine viewOnly={viewOnly} shareWith={targets} shareIds={shareIds} />
      ) : (
        <section className="card empty-state">
          <h2>{viewOnly ? "No clients shared with you" : "No clients yet"}</h2>
          <p className="note">{viewOnly
            ? "No clients have been shared with you yet. Your account manager shares clients with you from their Client overview."
            : "Clients show up here when they're ticked for you in Profile › Users, or when you're in a client's team on the Agency dashboard."}</p>
        </section>
      )}
    </main>
  );
}

export default guarded("/agency/clients", ClientOverviewPage);
