import "../(dashboard)/agency/agency.css";
import "../(dashboard)/agency/leads/leads.css";
import "./client-dashboard.css";
import { redirect } from "next/navigation";
import { teamMembers } from "@/lib/agency";
import { clientDaily, clientLeads, getLiClient } from "@/lib/lead-intel";
import { currentProfile } from "@/lib/users";
import LeadIntelClient from "../components/LeadIntelClient";
import ClientDashboardBar from "../components/ClientDashboardBar";

export const dynamic = "force-dynamic";
export const metadata = { title: "Lead dashboard · RyzeIQ" };

const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

// portal.digitalryze.com/client-dashboard: a client's own Lead intelligence, for their client login only.
export default async function ClientDashboard() {
  const me = await currentProfile();
  if (!me) redirect("/login?next=/client-dashboard");
  if (me.role !== "client") redirect("/agency/leads"); // staff use Lead intelligence
  const who = me.full_name?.trim() || me.email;
  if (!me.li_client_id) {
    return (
      <div className="cd-page">
        <ClientDashboardBar title="Lead dashboard" initials="?" who={who} />
        <main className="cd-main"><section className="card empty-state"><h2>No dashboard yet</h2><p className="note">Your login isn&apos;t linked to a dashboard. Please contact DigitalRYZE.</p></section></main>
      </div>
    );
  }
  let data;
  try {
    const [client, leads, daily, team] = await Promise.all([getLiClient(me, me.li_client_id), clientLeads(me, me.li_client_id), clientDaily(me, me.li_client_id), teamMembers()]);
    data = { client, leads, daily, team };
  } catch {
    return (
      <div className="cd-page">
        <ClientDashboardBar title="Lead dashboard" initials="?" who={who} />
        <main className="cd-main"><section className="card empty-state"><h2>Dashboard not available</h2><p className="note">Please contact DigitalRYZE.</p></section></main>
      </div>
    );
  }
  return (
    <div className="cd-page">
      <ClientDashboardBar title={data.client.name} sub={data.client.website ?? undefined} initials={initials(data.client.name)} who={who} />
      <main className="cd-main li-page">
        <LeadIntelClient client={data.client} initial={data.leads} daily={data.daily} team={data.team.map((t) => ({ id: t.id, name: t.name }))} meId={me.id} canManage={false} clientView />
      </main>
    </div>
  );
}
