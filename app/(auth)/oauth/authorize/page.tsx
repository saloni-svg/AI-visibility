import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { allowedRedirect, open, type Client } from "@/lib/mcp/oauth";
import Icon from "../../../components/Icon";
import { decide } from "./actions";

export const dynamic = "force-dynamic";

type Q = { response_type?: string; client_id?: string; redirect_uri?: string; state?: string; code_challenge?: string; code_challenge_method?: string };

// Shown when someone connects RyzeIQ in Claude: who is signed in, what Claude will be able to do,
// and Allow / Cancel. Signed-out visitors are sent to the login page first (proxy.ts) and come back.
export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const user = await currentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${new URLSearchParams(q as Record<string, string>)}`)}`);

  const client = open<Client>("client", q.client_id);
  const problem =
    q.response_type !== "code" ? "Unsupported request type."
      : !client ? "Unknown app. Remove the connector in Claude and add it again."
        : !q.redirect_uri || !client.redirect_uris.includes(q.redirect_uri) || !allowedRedirect(q.redirect_uri) ? "This app's return address isn't allowed."
          : !q.code_challenge || (q.code_challenge_method ?? "S256") !== "S256" ? "Missing security check (PKCE)."
            : null;

  return (
    <div className="auth-card">
      <h1>Connect RyzeIQ to Claude</h1>
      {problem ? (
        <p className="auth-error" role="alert"><Icon name="alert" size={16} /> {problem}</p>
      ) : (
        <>
          <p className="auth-lead">Claude is asking to use your RyzeIQ account (<b>{user.email}</b>).</p>
          <ul className="oauth-list">
            {[
              "Read AI visibility, rankings, keyword and domain data",
              "Read SEO plans and content drafts from the AI agents",
              "Run keyword and domain lookups for you",
            ].map((t) => <li key={t}><span className="check"><Icon name="check" size={14} /></span>{t}</li>)}
          </ul>
          <p className="note">Claude sees the same data you do. It can&apos;t change users or settings. You can disconnect any time in Claude&apos;s connector settings.</p>
          <form action={decide} className="oauth-actions">
            <input type="hidden" name="client_id" value={q.client_id} />
            <input type="hidden" name="redirect_uri" value={q.redirect_uri} />
            <input type="hidden" name="state" value={q.state ?? ""} />
            <input type="hidden" name="code_challenge" value={q.code_challenge} />
            <button type="submit" name="decision" value="allow" className="btn-primary">Allow</button>
            <button type="submit" name="decision" value="deny" className="btn-secondary">Cancel</button>
          </form>
        </>
      )}
      <style>{`
        .oauth-list { list-style: none; margin: 18px 0; padding: 0; display: grid; gap: 10px; }
        .oauth-list li { display: flex; align-items: center; gap: 10px; font-size: 14.5px; }
        .oauth-list .check { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; background: var(--good-soft); color: var(--good); flex: none; }
        .oauth-actions { display: flex; gap: 10px; margin-top: 20px; }
        .oauth-actions button { flex: 1; height: 44px; }
      `}</style>
    </div>
  );
}
