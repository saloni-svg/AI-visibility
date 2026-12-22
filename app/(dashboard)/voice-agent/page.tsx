import "../agency/agency.css";
import "./voice.css";
import { redirect } from "next/navigation";
import { guarded } from "@/lib/access-guard";
import { currentProfile } from "@/lib/users";
import { canConnectVoice, vapiCalls, vapiOptions, vapiStatus } from "@/lib/vapi";
import VoiceAgent from "../../components/VoiceAgent";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI voice agent · RyzeIQ" };

// Agents › AI voice agent: calls from DigitalRYZE's Vapi assistants (length, result, cost, recording, transcript).
async function VoiceAgentPage() {
  const me = await currentProfile();
  if (!me) redirect("/login");
  const status = await vapiStatus();
  let calls = null, options = { assistants: [] as { id: string; name: string }[], numbers: [] as { id: string; name: string }[] }, error: string | null = null;
  if (status !== "missing" && status.connected) {
    try { [calls, options] = await Promise.all([vapiCalls(me, "d14"), vapiOptions()]); } catch (e) { error = (e as Error).message; }
  }
  return (
    <main className="dash ag-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> AI Agents <span aria-hidden="true">›</span> AI voice agent</p>
          <h1>AI voice agent</h1>
          <p className="subtitle">Calls handled by your Vapi voice assistants: who called, how long, how it ended, what it cost, the recording and the transcript.</p>
        </div>
      </header>
      {status === "missing" ? (
        <section className="card empty-state empty-error">
          <h2>One setup step</h2>
          <p className="note">Run <code>supabase/migrations/0039_vapi.sql</code> in the Supabase SQL editor, then reload this page.</p>
        </section>
      ) : (
        <VoiceAgent connected={status.connected} connectedBy={status.by} connectedAt={status.at} canConnect={canConnectVoice(me)}
          initial={calls} assistants={options.assistants} numbers={options.numbers} initialError={error} />
      )}
    </main>
  );
}
export default guarded("/voice-agent", VoiceAgentPage);
