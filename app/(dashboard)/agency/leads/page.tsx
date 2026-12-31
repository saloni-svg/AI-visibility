import "../agency.css";
import "./leads.css";
import { redirect } from "next/navigation";
import { listClients } from "@/lib/agency";
import { canManageLi, LI_SETUP, listLiClients } from "@/lib/lead-intel";
import { currentProfile } from "@/lib/users";
import Link from "next/link";
import { trashCount } from "@/lib/trash";
import LeadIntelList from "../../../components/LeadIntelList";
import { guarded } from "@/lib/access-guard";

export const dynamic = "force-dynamic";

async function LeadIntelligencePage() {
  const me = await currentProfile();
  if (!me) redirect("/login");
  const [{ clients, ready }, agency, inTrash] = await Promise.all([listLiClients(me), listClients(), trashCount(me).catch(() => 0)]);
  const taken = new Set(clients.map((c) => c.client_id));

  return (
    <main className="dash ag-page li-top">
      <header className="page-header">
        <div>
          <h1>Lead intelligence</h1>
          <p className="note">Every lead your clients get, from every channel, as it comes in. Add a client, connect their lead sources, then click their name.</p>
        </div>
        <Link href="/agency/leads/trash" className="li-trash-link">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></svg>
          Trash{inTrash > 0 && <b>{inTrash}</b>}
        </Link>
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

export default guarded("/agency/leads", LeadIntelligencePage);
