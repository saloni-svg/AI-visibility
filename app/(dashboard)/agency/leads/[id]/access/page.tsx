import "../../../agency.css";
import "../../leads.css";
import { redirect } from "next/navigation";
import { listClientLogins } from "@/lib/client-logins";
import { getLiClient } from "@/lib/lead-intel";
import { currentProfile } from "@/lib/users";
import ClientAccess from "../../../../../components/ClientAccess";
import LeadIntelHeader from "../../../../../components/LeadIntelHeader";
import { guarded } from "@/lib/access-guard";

export const dynamic = "force-dynamic";

// Lead intelligence › Client access: logins for the client's own Client dashboard.
async function ClientAccessPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await currentProfile();
  if (!me) redirect("/login");
  let data;
  try {
    const [client, list] = await Promise.all([getLiClient(me, id), listClientLogins(me, id)]);
    data = { client, ...list };
  } catch (e) {
    return (
      <main className="dash ag-page">
        <section className="card empty-state empty-error"><h2>Can&apos;t open this</h2><p className="note">{(e as Error).message}</p></section>
      </main>
    );
  }
  return (
    <main className="dash ag-page li-page li-top">
      <LeadIntelHeader client={data.client} tab="access" />
      {data.ready ? <ClientAccess clientId={data.client.id} clientName={data.client.name} logins={data.logins} /> : (
        <section className="card empty-state empty-error">
          <h2>One setup step</h2>
          <p className="note">Run <code>supabase/migrations/0038_client_logins.sql</code> in the Supabase SQL editor, then reload this page.</p>
        </section>
      )}
    </main>
  );
}
export default guarded("/agency/leads/[id]/access", ClientAccessPage);
