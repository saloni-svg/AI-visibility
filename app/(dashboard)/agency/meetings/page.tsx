import "../agency.css";
import "./meetings.css";
import { redirect } from "next/navigation";
import { accountManagers, fathomStatus, hasFathom, sharedWithMe } from "@/lib/fathom";
import { currentProfile } from "@/lib/users";
import { guarded } from "@/lib/access-guard";
import Meetings from "../../../components/Meetings";

export const dynamic = "force-dynamic";

// Each person's own Fathom meetings, and the meetings others shared with them.
async function MeetingsPage({ searchParams }: { searchParams: Promise<{ fathom?: string; fathom_error?: string }> }) {
  const me = await currentProfile();
  if (!me) redirect("/login");
  const sp = await searchParams;
  const [status, managers, shared] = await Promise.all([fathomStatus(me.id), accountManagers(me.id), sharedWithMe(me)]);

  return (
    <main className="dash ag-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> Agency <span aria-hidden="true">›</span> Meetings</p>
          <h1>Meetings</h1>
          <p className="subtitle">Your Fathom meeting recordings. Share a meeting with an account manager and they get its key summary and full transcript.</p>
        </div>
      </header>
      {status === "missing" ? (
        <section className="card empty-state empty-error">
          <h2>One setup step</h2>
          <p className="note">Run <code>supabase/migrations/0036_fathom.sql</code> in the Supabase SQL editor, then reload this page.</p>
        </section>
      ) : (
        <Meetings
          connected={status.connected} configured={hasFathom()} managers={managers} shared={shared}
          isManager={me.role === "account_manager"} flash={sp.fathom === "connected" ? { ok: true, text: "Fathom connected." } : sp.fathom_error ? { ok: false, text: sp.fathom_error } : null}
        />
      )}
    </main>
  );
}
export default guarded("/agency/meetings", MeetingsPage);
