import "../agency.css";
import "./leads.css";
import { redirect } from "next/navigation";
import { listClients } from "@/lib/agency";
import { canManageLi, LI_SETUP, listLiClients } from "@/lib/lead-intel";
import { currentProfile } from "@/lib/users";
import LeadIntelList from "../../../components/LeadIntelList";

export const dynamic = "force-dynamic";

export default async function LeadIntelligencePage() {
  const me = await currentProfile();
  if (!me) redirect("/login");
  const [{ clients, ready }, agency] = await Promise.all([listLiClients(me), listClients()]);
  const taken = new Set(clients.map((c) => c.client_id));

  return (
    <main className="dash ag-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> Agency <span aria-hidden="true">›</span> Lead intelligence</p>
          <h1>Lead intelligence</h1>
          <p className="note">Every lead your clients get, from every channel, as it comes in. Add a client, connect their lead sources, then click their name.</p>
        </div>
      </header>
      {ready ? (
        <LeadIntelList
          clients={clients}
          available={agency.clients.filter((c) => !taken.has(c.id) && c.status !== "ended").map((c) => ({ id: c.id, name: c.name, services: c.services }))}
          canManage={canManageLi(me)}
        />
      ) : (
        <section className="card empty-state empty-error">
          <h2>One setup step</h2>
          <p className="note">{LI_SETUP} Then reload this page.</p>
        </section>
      )}
    </main>
  );
}
