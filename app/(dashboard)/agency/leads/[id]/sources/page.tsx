import "../../../agency.css";
import "../../leads.css";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { canManageLi, clientLeads, getLiClient } from "@/lib/lead-intel";
import { leadOptions } from "@/lib/lead-sources";
import { agencyGbpInfo } from "@/lib/gbp-agency";
import { orderStats } from "@/lib/lead-orders";
import { currentProfile } from "@/lib/users";
import LeadIntelHeader from "../../../../../components/LeadIntelHeader";
import LeadIntelSources, { type SourceStats } from "../../../../../components/LeadIntelSources";
import { guarded } from "@/lib/access-guard";

export const dynamic = "force-dynamic";

async function LeadSourcesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await currentProfile();
  if (!me) redirect("/login");
  const manager = canManageLi(me);
  let client, leads;
  try {
    [client, leads] = await Promise.all([getLiClient(me, id, true), clientLeads(me, id)]);
  } catch (e) {
    return <main className="dash ag-page"><section className="card empty-state empty-error"><h2>Can&apos;t open this client</h2><p className="note">{(e as Error).message}</p></section></main>;
  }
  const options = manager ? await leadOptions().catch(() => ({ list: [], errors: ["Couldn't list the GoHighLevel / monday.com accounts."] })) : { list: [], errors: [] };
  const gbpAccounts = manager ? await agencyGbpInfo("all").catch(() => []) : [];
  const orders = await orderStats(id).catch(() => ({ ready: true, month: 0, last: null, store: null, testOnly: false }));
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? "portal.digitalryze.com"}`;
  // This month's leads by how they came in, and by channel.
  const start = new Date(); start.setDate(1); start.setHours(0, 0, 0, 0);
  const stats: SourceStats = { via: {}, channel: {} };
  for (const l of leads) {
    const month = Date.parse(l.received_at) >= +start;
    for (const [bucket, k] of [[stats.via, l.via], [stats.channel, l.channel]] as const) {
      const s = (bucket as Record<string, { month: number; last: string | null }>)[k] ??= { month: 0, last: null };
      if (month) s.month++;
      if (!s.last || l.received_at > s.last) s.last = l.received_at;
    }
  }
  const connected = [client.snippet_seen_at, client.crm_account, client.ads_account || stats.via.google_ads_form, client.gbp_location, client.callrail || stats.channel.phone, stats.via.webhook, orders.last].filter(Boolean).length;
  return (
    <main className="dash ag-page li-page li-top">
      <LeadIntelHeader client={client} tab="sources" connected={connected} access={["owner", "admin", "account_manager"].includes(me.role)} />
      <LeadIntelSources client={client} secret={client.secret ?? null} origin={origin} options={options.list} optionErrors={options.errors} stats={stats} canManage={manager} gbpAccounts={gbpAccounts} orders={orders} />
    </main>
  );
}

export default guarded("/agency/leads/[id]/sources", LeadSourcesPage);
