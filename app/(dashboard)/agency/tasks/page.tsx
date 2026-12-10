import "../agency.css";
import { redirect } from "next/navigation";
import { listClients, teamMembers } from "@/lib/agency";
import { isManager, listTasks } from "@/lib/agency-tasks";
import { deptName } from "@/lib/agency-shared";
import { listDepartments } from "@/lib/departments";
import { currentProfile } from "@/lib/users";
import TeamTasks from "../../../components/TeamTasks";

export const dynamic = "force-dynamic";

export default async function TeamTasksPage() {
  const me = await currentProfile();
  if (!me) redirect("/login");
  const [{ tasks, ready }, { clients }, team, departments] = await Promise.all([listTasks(me), listClients(), teamMembers(), listDepartments()]);

  return (
    <main className="dash ag-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> Agency <span aria-hidden="true">›</span> Task management</p>
          <h1>Task management</h1>
          <p className="subtitle">{isManager(me)
            ? "What everyone is working on, for which client, and where each task stands."
            : me.department
              ? `Your tasks and the ${deptName(departments, me.department)} team's work: for which client, and where each task stands.`
              : "Your tasks. Ask the owner or an admin to set your department to see your team's work too."}</p>
        </div>
      </header>
      {ready ? (
        <TeamTasks tasks={tasks} clients={clients.map((c) => ({ id: c.id, name: c.name, team: c.team }))} team={team} meId={me.id} isManager={isManager(me)} myDept={me.department ?? null} departments={departments} />
      ) : (
        <section className="card empty-state empty-error">
          <h2>One setup step</h2>
          <p className="note">Run <code>supabase/migrations/0021_agency_tasks.sql</code> in the Supabase SQL editor, then reload this page.</p>
        </section>
      )}
    </main>
  );
}
