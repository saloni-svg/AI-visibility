import "../../agency.css";
import "../leads.css";
import { redirect } from "next/navigation";
import { teamMembers } from "@/lib/agency";
import { canManageLi, clientDaily, clientLeads, getLiClient } from "@/lib/lead-intel";
import { currentProfile } from "@/lib/users";
import { clientOrders } from "@/lib/lead-orders";
import LeadIntelOrders from "../../../../components/LeadIntelOrders";
import LeadIntelClient from "../../../../components/LeadIntelClient";
import LeadIntelHeader from "../../../../components/LeadIntelHeader";
import { guarded } from "@/lib/access-guard";

export const dynamic = "force-dynamic";

async function LeadClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await currentProfile();
  if (!me) redirect("/login");
  let data;
  try {
    const [client, leads, team, daily, orders] = await Promise.all([getLiClient(me, id), clientLeads(me, id), teamMembers(), clientDaily(me, id), clientOrders(me, id).catch(() => null)]);
    data = { client, leads, team, daily, orders };
  } catch (e) {
    return (
      <main className="dash ag-page">
        <section className="card empty-state empty-error"><h2>Can&apos;t open this client</h2><p className="note">{(e as Error).message}</p></section>
      </main>
    );
  }
  return (
    <main className="dash ag-page li-page li-top">
      <LeadIntelHeader client={data.client} tab="overview" access={["owner", "admin", "account_manager"].includes(me.role)} />
      <LeadIntelClient client={data.client} initial={data.leads} daily={data.daily} team={data.team.map((t) => ({ id: t.id, name: t.name }))} meId={me.id} canManage={canManageLi(me)} orders={data.orders ?? undefined} />
      {data.orders && data.orders.length > 0 && <LeadIntelOrders orders={data.orders} />}
    </main>
  );
}

export default guarded("/agency/leads/[id]", LeadClientPage);
