import "../agency.css";
import { redirect } from "next/navigation";
import { canAddClients, listClients, teamMembers } from "@/lib/agency";
import { listTasks } from "@/lib/agency-tasks";
import { currentProfile } from "@/lib/users";
import TeamTasks from "../../../components/TeamTasks";

export const dynamic = "force-dynamic";

export default async function TeamTasksPage() {
  const me = await currentProfile();
  if (!me) redirect("/login");
  const [{ tasks, ready }, { clients }, team] = await Promise.all([listTasks(), listClients(), teamMembers()]);

  return (
    <main className="dash ag-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> Agency <span aria-hidden="true">›</span> Team tasks</p>
          <h1>Team tasks</h1>
          <p className="subtitle">What everyone is working on, for which client, and where each task stands.</p>
        </div>
      </header>
      {ready ? (
        <TeamTasks tasks={tasks} clients={clients.map((c) => ({ id: c.id, name: c.name, team: c.team }))} team={team} meId={me.id} isManager={canAddClients(me)} />
      ) : (
        <section className="card empty-state empty-error">
          <h2>One setup step</h2>
          <p className="note">Run <code>supabase/migrations/0021_agency_tasks.sql</code> in the Supabase SQL editor, then reload this page.</p>
        </section>
      )}
    </main>
  );
}
