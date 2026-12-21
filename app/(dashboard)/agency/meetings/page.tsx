import "../agency.css";
import "./meetings.css";
import { redirect } from "next/navigation";
import { fathomStatus, hasFathom, meetingPeople, sharedWithMe, teamToShareWith } from "@/lib/fathom";
import { currentProfile } from "@/lib/users";
import { guarded } from "@/lib/access-guard";
import Meetings from "../../../components/Meetings";

export const dynamic = "force-dynamic";

// Fathom meetings. Account managers: their own. Owner: everyone's, filtered by who took the meeting.
async function MeetingsPage({ searchParams }: { searchParams: Promise<{ fathom?: string; fathom_error?: string }> }) {
  const me = await currentProfile();
  if (!me) redirect("/login");
  const sp = await searchParams;
  const status = await fathomStatus(me.id);
  const owner = me.role === "owner";
  // Account managers also see meetings shared with them (Meetings › All).
  const [people, team, shared] = status === "missing" ? [[], [], []] : await Promise.all([meetingPeople(me), teamToShareWith(), owner ? Promise.resolve([]) : sharedWithMe(me)]);

  return (
    <main className="dash ag-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> Agency <span aria-hidden="true">›</span> Meetings</p>
          <h1>Meetings</h1>
          <p className="subtitle">{owner
            ? "Fathom meetings from you and every account manager who connected Fathom. Share a meeting and the people you pick see its key summary and transcript in Meeting details."
            : "Your Fathom meeting recordings, and meetings shared with you (under All). Share any meeting with whoever you like."}</p>
        </div>
      </header>
      {status === "missing" ? (
        <section className="card empty-state empty-error">
          <h2>One setup step</h2>
          <p className="note">Run <code>supabase/migrations/0036_fathom.sql</code> in the Supabase SQL editor, then reload this page.</p>
        </section>
      ) : (
        <Meetings
          meId={me.id} connected={status.connected} configured={hasFathom()} owner={owner}
          people={people.map((p) => (p.id === me.id ? { ...p, connected: status.connected } : p))}
          team={team.filter((t) => t.id !== me.id)} shared={shared}
          flash={sp.fathom === "connected" ? { ok: true, text: "Fathom connected." } : sp.fathom_error ? { ok: false, text: sp.fathom_error } : null}
        />
      )}
    </main>
  );
}
export default guarded("/agency/meetings", MeetingsPage);
