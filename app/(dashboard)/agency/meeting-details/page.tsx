import "../agency.css";
import "../meetings/meetings.css";
import { redirect } from "next/navigation";
import { sharedWithMe } from "@/lib/fathom";
import { currentProfile } from "@/lib/users";
import { guarded } from "@/lib/access-guard";
import { MeetingDetails } from "../../../components/Meetings";

export const dynamic = "force-dynamic";

// Fathom meetings someone shared with me: key summary and transcript.
async function MeetingDetailsPage() {
  const me = await currentProfile();
  if (!me) redirect("/login");
  const shared = await sharedWithMe(me);
  return (
    <main className="dash ag-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> Agency <span aria-hidden="true">›</span> Meeting details</p>
          <h1>Meeting details</h1>
          <p className="subtitle">Meetings shared with you, with their key summary and full transcript.</p>
        </div>
      </header>
      <MeetingDetails shared={shared} />
    </main>
  );
}
export default guarded("/agency/meeting-details", MeetingDetailsPage);
