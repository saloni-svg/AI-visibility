"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { removeAnalysis, resendAnalysisEmail, startAnalysis } from "@/app/(dashboard)/website-analysis/actions";

type Row = { id: string; domain: string; name: string | null; email: string | null; status: "running" | "ready" | "failed"; step: string | null; error: string | null; created_at: string; emailed_at: string | null; email_error: string | null; score: number | null };

async function safe<T>(call: () => Promise<T>): Promise<T | { error: string }> {
  try { return await call(); } catch { return { error: "Couldn't reach the server. Try again." }; }
}
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function WebsiteAnalysisTest({ rows, countries }: { rows: Row[]; countries: { code: string; name: string }[] }) {
  const router = useRouter();
  const [f, setF] = useState({ domain: "", name: "", email: "", country: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const running = rows.some((r) => r.status === "running");

  // While a report is being built, check every 5 seconds.
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [running, router]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    start(async () => {
      const r = await safe(() => startAnalysis(f));
      if ("error" in r) return setMsg({ ok: false, text: r.error });
      setMsg({ ok: true, text: f.email ? `Building the report. It will be emailed to ${f.email} in 1–3 minutes.` : "Building the report (1–3 minutes)." });
      setF((x) => ({ ...x, domain: "" }));
      router.refresh();
    });
  }
  function resend(r: Row) {
    const to = prompt("Send the report to:", r.email ?? "");
    if (!to) return;
    start(async () => {
      const res = await safe(() => resendAnalysisEmail(r.id, to));
      setMsg("error" in res ? { ok: false, text: res.error } : { ok: true, text: `Email sent to ${res.to}.` });
      router.refresh();
    });
  }
  function remove(r: Row) {
    if (!confirm(`Remove the report for ${r.domain}?`)) return;
    start(async () => {
      const res = await safe(() => removeAnalysis(r.id));
      if ("error" in res) setMsg({ ok: false, text: res.error });
      router.refresh();
    });
  }

  return (
    <>
      <form className="wa-form" onSubmit={submit} noValidate>
        <label className="wa-field wa-grow">Website
          <input value={f.domain} onChange={(e) => setF({ ...f, domain: e.target.value })} placeholder="example.com" required autoFocus />
        </label>
        <label className="wa-field">Name <span className="muted">(optional)</span>
          <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Jane Smith" />
        </label>
        <label className="wa-field">Email the report to <span className="muted">(optional)</span>
          <input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="you@company.com" />
        </label>
        <label className="wa-field">Country
          <select value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })}>
            <option value="">Find from the website</option>
            {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
        </label>
        <button type="submit" className="btn-primary wa-go" disabled={busy || !f.domain.trim()}>{busy ? "Starting…" : "Analyse website"}</button>
      </form>
      {msg && <p className={msg.ok ? "wa-msg" : "wa-msg is-error"} role="status">{msg.text}</p>}

      <section className="wa-list">
        <h2>Reports</h2>
        {!rows.length ? <p className="muted">No reports yet. Analyse a website above.</p> : (
          <table className="wa-table">
            <thead><tr><th scope="col">Website</th><th scope="col">Sent to</th><th scope="col">Status</th><th scope="col">Score</th><th scope="col">Created</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><strong>{r.domain}</strong>{r.name && <div className="muted">{r.name}</div>}</td>
                  <td>{r.email ?? <span className="muted">–</span>}
                    {r.status === "ready" && r.email && <div className={r.emailed_at ? "wa-ok" : "wa-bad"}>{r.emailed_at ? "Email sent" : `Not sent${r.email_error ? `: ${r.email_error}` : ""}`}</div>}
                  </td>
                  <td>
                    {r.status === "running" && <span className="wa-status is-run"><span className="wa-spin" aria-hidden="true" />{r.step ?? "Working"}…</span>}
                    {r.status === "ready" && <span className="wa-status is-ok">Ready</span>}
                    {r.status === "failed" && <span className="wa-status is-bad" title={r.error ?? ""}>Failed{r.error ? `: ${r.error}` : ""}</span>}
                  </td>
                  <td>{r.score ?? <span className="muted">–</span>}</td>
                  <td className="muted">{when(r.created_at)}</td>
                  <td className="wa-actions">
                    {r.status === "ready" && <a href={`/analysis/${r.id}`} target="_blank" rel="noreferrer">Open report</a>}
                    {r.status === "ready" && <button type="button" onClick={() => resend(r)} disabled={busy}>Email</button>}
                    {r.status !== "running" && <button type="button" onClick={() => remove(r)} disabled={busy}>Remove</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
