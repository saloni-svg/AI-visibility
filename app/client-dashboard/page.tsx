import { teamMembers } from "@/lib/agency";
import { clientDaily, clientLeads, getLiClient } from "@/lib/lead-intel";
import { currentProfile } from "@/lib/users";
import LeadIntelClient from "../components/LeadIntelClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Client dashboard · RyzeIQ" };

const Notice = ({ title, text }: { title: string; text: string }) => (
  <section className="card empty-state"><h2>{title}</h2><p className="note">{text}</p></section>
);

// portal.digitalryze.com/client-dashboard: a client's own Lead intelligence (the layout checks the login).
export default async function ClientDashboard() {
  const me = (await currentProfile())!;
  if (!me.li_client_id) return <Notice title="No dashboard yet" text="Your login isn't linked to a dashboard. Please contact DigitalRYZE." />;
  try {
    const [client, leads, daily, team] = await Promise.all([getLiClient(me, me.li_client_id), clientLeads(me, me.li_client_id), clientDaily(me, me.li_client_id), teamMembers()]);
    return (
      <div className="li-page cd-li">
        <LeadIntelClient client={client} initial={leads} daily={daily} team={team.map((t) => ({ id: t.id, name: t.name }))} meId={me.id} canManage={false} clientView />
      </div>
    );
  } catch {
    return <Notice title="Dashboard not available" text="Please contact DigitalRYZE." />;
  }
}
