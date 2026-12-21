"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { changeClientPassword, saveClientProfile } from "../client-dashboard/actions";

type Msg = { ok: boolean; text: string } | null;
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
const safe = <T,>(p: Promise<T>) => p.catch(() => ({ error: "Something went wrong. Reload the page and try again." }));

// Client dashboard › Settings: their profile, their business and their password.
export default function ClientSettings({ profile, business }: {
  profile: { full_name: string | null; email: string; phone: string | null; job_title: string | null; created_at: string; last_sign_in_at: string | null };
  business: { name: string; website: string | null } | null;
}) {
  const router = useRouter();
  const [f, setF] = useState({ full_name: profile.full_name ?? "", phone: profile.phone ?? "", job_title: profile.job_title ?? "" });
  const [pMsg, setPMsg] = useState<Msg>(null);
  const [savingP, startP] = useTransition();
  const [pw, setPw] = useState({ a: "", b: "" });
  const [wMsg, setWMsg] = useState<Msg>(null);
  const [savingW, startW] = useTransition();

  function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    startP(async () => {
      const r = await safe(saveClientProfile(f));
      setPMsg("error" in r ? { ok: false, text: r.error } : { ok: true, text: "Saved." });
      if (!("error" in r)) router.refresh();
    });
  }
  function savePassword(e: React.FormEvent) {
    e.preventDefault();
    if (pw.a !== pw.b) return setWMsg({ ok: false, text: "The two passwords don't match." });
    startW(async () => {
      const r = await safe(changeClientPassword(pw.a));
      setWMsg("error" in r ? { ok: false, text: r.error } : { ok: true, text: "Password changed. Use it next time you sign in." });
      if (!("error" in r)) setPw({ a: "", b: "" });
    });
  }

  return (
    <div className="cd-settings">
      <div className="cd-settings-head"><h1>Settings</h1><p className="note">Your profile and password.</p></div>

      <section className="card cd-card">
        <div className="cd-card-head"><h2>Your profile</h2></div>
        <form className="cd-card-body" onSubmit={saveProfile}>
          <div className="cd-grid">
            <label className="ag-field">Name<input value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} required maxLength={120} autoComplete="name" /></label>
            <label className="ag-field">Email<input value={profile.email} disabled /><span className="cd-hint">Your sign-in email. Ask DigitalRYZE to change it.</span></label>
            <label className="ag-field">Phone<input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} maxLength={40} autoComplete="tel" /></label>
            <label className="ag-field">Job title<input value={f.job_title} onChange={(e) => setF({ ...f, job_title: e.target.value })} maxLength={120} autoComplete="organization-title" /></label>
          </div>
          <div className="cd-foot">
            {pMsg && <span className={pMsg.ok ? "cd-ok" : "field-error"} role="status">{pMsg.text}</span>}
            <button type="submit" className="btn-primary btn-small" disabled={savingP}>{savingP ? "Saving…" : "Save profile"}</button>
          </div>
        </form>
      </section>

      <section className="card cd-card">
        <div className="cd-card-head"><h2>Password</h2></div>
        <form className="cd-card-body" onSubmit={savePassword}>
          <div className="cd-grid">
            <label className="ag-field">New password<input type="password" value={pw.a} onChange={(e) => setPw({ ...pw, a: e.target.value })} minLength={8} required autoComplete="new-password" placeholder="At least 8 characters" /></label>
            <label className="ag-field">Type it again<input type="password" value={pw.b} onChange={(e) => setPw({ ...pw, b: e.target.value })} minLength={8} required autoComplete="new-password" /></label>
          </div>
          <div className="cd-foot">
            {wMsg && <span className={wMsg.ok ? "cd-ok" : "field-error"} role="status">{wMsg.text}</span>}
            <button type="submit" className="btn-primary btn-small" disabled={savingW}>{savingW ? "Saving…" : "Change password"}</button>
          </div>
        </form>
      </section>

      <section className="card cd-card">
        <div className="cd-card-head"><h2>Account</h2></div>
        <dl className="cd-card-body cd-facts">
          <div><dt>Business</dt><dd>{business?.name ?? "—"}</dd></div>
          <div><dt>Website</dt><dd>{business?.website ?? "—"}</dd></div>
          <div><dt>Account created</dt><dd>{when(profile.created_at)}</dd></div>
          <div><dt>Last sign-in</dt><dd>{when(profile.last_sign_in_at)}</dd></div>
        </dl>
      </section>
    </div>
  );
}
