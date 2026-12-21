"use client";

import { useState, useTransition } from "react";
import { signOut } from "../(auth)/actions";
import { changeClientPassword } from "../client-dashboard/actions";

// The top of the Client dashboard: the client's name, who's signed in, Change password, Sign out.
export default function ClientDashboardBar({ title, sub, initials, who }: { title: string; sub?: string; initials: string; who: string }) {
  const [pw, setPw] = useState(false);
  return (
    <header className="cd-bar">
      <div className="cd-brand">
        <span className="li-avatar" aria-hidden="true">{initials}</span>
        <div><b>{title}</b><span>{sub ? `${sub} · ` : ""}Lead dashboard</span></div>
      </div>
      <div className="cd-user">
        <span className="cd-who">{who}</span>
        <button type="button" className="btn-secondary btn-small" onClick={() => setPw(true)}>Change password</button>
        <form action={signOut}><button type="submit" className="btn-secondary btn-small">Sign out</button></form>
      </div>
      {pw && <PasswordBox onClose={() => setPw(false)} />}
    </header>
  );
}

function PasswordBox({ onClose }: { onClose: () => void }) {
  const [a, setA] = useState(""), [b, setB] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  function save(e: React.FormEvent) {
    e.preventDefault();
    if (a !== b) return setMsg({ ok: false, text: "The two passwords don't match." });
    start(async () => {
      const r = await changeClientPassword(a).catch(() => ({ error: "Something went wrong. Reload the page and try again." }));
      setMsg("error" in r ? { ok: false, text: r.error } : { ok: true, text: "Password changed." });
      if (!("error" in r)) { setA(""); setB(""); }
    });
  }
  return (
    <div className="ag-modal" role="dialog" aria-modal="true" aria-label="Change password" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="ag-form cd-pw" onSubmit={save}>
        <div className="ag-form-head"><h2>Change password</h2></div>
        <div className="ag-form-body">
          <label className="ag-field">New password<input type="password" autoComplete="new-password" minLength={8} required value={a} onChange={(e) => setA(e.target.value)} /></label>
          <label className="ag-field">Type it again<input type="password" autoComplete="new-password" minLength={8} required value={b} onChange={(e) => setB(e.target.value)} /></label>
          {msg && <p className={msg.ok ? "cd-ok" : "field-error"} role="status">{msg.text}</p>}
        </div>
        <div className="ag-form-foot">
          <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save password"}</button>
        </div>
      </form>
    </div>
  );
}
