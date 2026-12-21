"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ClientLogin } from "@/lib/client-logins";
import { addClientAccess, removeClientAccess, resetClientAccess } from "../(dashboard)/agency/leads/actions";

const STALE = "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and try again.";
async function safe<T>(call: () => Promise<T>): Promise<T | { error: string }> {
  try { return await call(); } catch { return { error: STALE }; }
}
const DASHBOARD = "https://portal.digitalryze.com/client-dashboard";
const seen = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "Not signed in yet");

// Lead intelligence › Client access: who at the client can open their Client dashboard.
export default function ClientAccess({ clientId, clientName, logins }: { clientId: string; clientName: string; logins: ClientLogin[] }) {
  const router = useRouter();
  const [f, setF] = useState({ name: "", email: "" });
  const [error, setError] = useState("");
  const [given, setGiven] = useState<{ email: string; password: string; reset?: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, start] = useTransition();

  function add(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setGiven(null); setCopied(false);
    start(async () => {
      const r = await safe(() => addClientAccess(clientId, f));
      if ("error" in r) return setError(r.error);
      setGiven({ email: r.email, password: r.password });
      setF({ name: "", email: "" });
      router.refresh();
    });
  }
  function reset(l: ClientLogin) {
    if (!confirm(`Make a new password for ${l.email}? The old one stops working.`)) return;
    setError(""); setGiven(null); setCopied(false);
    start(async () => {
      const r = await safe(() => resetClientAccess(l.id));
      if ("error" in r) return setError(r.error);
      setGiven({ email: r.email, password: r.password, reset: true });
    });
  }
  function remove(l: ClientLogin) {
    if (!confirm(`Remove ${l.email}'s access? They won't be able to sign in any more.`)) return;
    setError(""); setGiven(null);
    start(async () => {
      const r = await safe(() => removeClientAccess(clientId, l.id));
      if ("error" in r) return setError(r.error);
      router.refresh();
    });
  }
  const details = given ? `Your ${clientName} lead dashboard\n${DASHBOARD}\n\nEmail: ${given.email}\nPassword: ${given.password}\n\nYou can change the password after signing in.` : "";

  return (
    <section className="card ca-card">
      <div className="ca-head">
        <h2>Client logins</h2>
        <p className="note">People at {clientName} who can sign in to see their own lead dashboard at <b>{DASHBOARD.replace("https://", "")}</b>. They only see {clientName}&apos;s leads, and can mark leads Qualified or Unqualified and change their stage.</p>
      </div>
      <form className="ca-form" onSubmit={add}>
        <label className="ag-field">Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Priya Mehta" /></label>
        <label className="ag-field">Email<input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="name@client.com" /></label>
        <button type="submit" className="btn-primary" disabled={busy || !f.email.trim()}>{busy ? "Working…" : "+ Give access"}</button>
      </form>
      {error && <p className="field-error ca-pad" role="alert">{error}</p>}
      {given && (
        <div className="ca-given" role="status">
          <p><b>{given.reset ? "New password made." : "Access given."}</b> Send these login details to the client. The password is shown only once.</p>
          <pre>{details}</pre>
          <button type="button" className="btn-secondary btn-small" onClick={() => { navigator.clipboard.writeText(details).then(() => setCopied(true)); }}>{copied ? "Copied ✓" : "Copy login details"}</button>
        </div>
      )}
      <ul className="ca-list">
        {logins.map((l) => (
          <li key={l.id}>
            <div>
              <b>{l.name || l.email}</b>
              <span className="note">{l.name ? `${l.email} · ` : ""}Last signed in: {seen(l.last_sign_in_at)}</span>
            </div>
            <span className="ca-actions">
              <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={() => reset(l)}>Reset password</button>
              <button type="button" className="btn-secondary btn-small ca-remove" disabled={busy} onClick={() => remove(l)}>Remove</button>
            </span>
          </li>
        ))}
        {!logins.length && <li className="note ca-empty">No one has access yet. Add the client&apos;s email above to give them a login.</li>}
      </ul>
    </section>
  );
}
