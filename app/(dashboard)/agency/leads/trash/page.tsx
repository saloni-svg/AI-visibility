import "../../agency.css";
import "../leads.css";
import Link from "next/link";
import { redirect } from "next/navigation";
import { teamMembers } from "@/lib/agency";
import { listTrash, TRASH_SETUP } from "@/lib/trash";
import { currentProfile } from "@/lib/users";
import TrashList from "../../../../components/LeadIntelTrash";
import { guarded } from "@/lib/access-guard";

export const dynamic = "force-dynamic";

// Lead intelligence › Trash: removed clients and orders. Anyone who removed them can put them back;
// only owners and admins delete for good.
async function TrashPage() {
  const me = await currentProfile();
  if (!me) redirect("/login");
  if (me.role === "client") redirect("/client-dashboard");
  const [t, team] = await Promise.all([listTrash(me), teamMembers().catch(() => [])]);
  const names = Object.fromEntries(team.map((m) => [m.id, m.name]));
  return (
    <main className="dash ag-page li-top">
      <header className="page-header">
        <div>
          <p className="crumbs"><Link href="/agency/leads">← All clients</Link></p>
          <h1>Trash</h1>
          <p className="note">Clients and orders removed from Lead intelligence. Put them back any time; only an owner or admin can delete them for good.</p>
        </div>
      </header>
      {t.ready ? <TrashList clients={t.clients} orders={t.orders} names={names} canPurge={me.role === "owner" || me.role === "admin"} canRestoreClients={me.role === "owner" || me.role === "admin"} />
        : <section className="card empty-state empty-error"><h2>One setup step</h2><p className="note">{TRASH_SETUP}</p></section>}
    </main>
  );
}

export default guarded("/agency/leads", TrashPage);
