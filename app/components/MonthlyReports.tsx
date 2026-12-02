"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ReportKind, ReportSettings, SavedReport } from "@/lib/monthly-report";
import { generateMonthlyReport, saveReportSettings } from "../(dashboard)/monthly-reports/actions";

type Account = { id: string; name: string };
type RowData = { client: { id: string; name: string; website: string | null }; settings: ReportSettings; saved: boolean; reports: SavedReport[] };
const SOURCES: { kind: ReportKind; label: string; key: "ads_account" | "ga4_account" | "gsc_account"; list: "ads" | "ga4" | "gsc" }[] = [
  { kind: "ads", label: "Google Ads", key: "ads_account", list: "ads" },
  { kind: "web", label: "Website traffic (GA4)", key: "ga4_account", list: "ga4" },
  { kind: "gsc", label: "Search Console", key: "gsc_account", list: "gsc" },
];
const LABEL: Record<ReportKind, string> = { ads: "Google Ads", web: "Website traffic", gsc: "Search Console" };
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

export default function MonthlyReports({ rows, accounts, accountsError, canEdit, defaultMonth }: {
  rows: RowData[]; accounts: Record<"ads" | "ga4" | "gsc", Account[]>; accountsError: string | null; canEdit: boolean; defaultMonth: string;
}) {
  if (!rows.length) return <section className="card empty-state"><h2>No clients yet</h2><p className="note">Add clients in the Agency dashboard first.</p></section>;
  return (
    <>
      {accountsError && <p className="field-error">Couldn&apos;t load all Windsor.ai accounts: {accountsError}</p>}
      <div className="mr-list">
        {rows.map((r) => <ClientReport key={r.client.id} row={r} accounts={accounts} canEdit={canEdit} defaultMonth={defaultMonth} />)}
      </div>
    </>
  );
}

function ClientReport({ row, accounts, canEdit, defaultMonth }: { row: RowData; accounts: Record<"ads" | "ga4" | "gsc", Account[]>; canEdit: boolean; defaultMonth: string }) {
  const router = useRouter();
  const [s, setS] = useState<ReportSettings>(row.settings);
  const [month, setMonth] = useState(defaultMonth);
  const [busy, setBusy] = useState<"" | "save" | "gen">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = JSON.stringify(s) !== JSON.stringify(row.settings) || !row.saved;
  const on = (k: ReportKind) => s[`include_${k}`];
  const months = [...new Set(row.reports.map((r) => r.month))].sort().reverse();

  async function save(next = s) {
    setBusy("save"); setMsg(null);
    const r = await saveReportSettings(next);
    setBusy("");
    if ("error" in r) setMsg({ ok: false, text: r.error }); else { setMsg({ ok: true, text: "Saved." }); router.refresh(); }
  }
  async function generate() {
    setBusy("gen"); setMsg(null);
    const r = await generateMonthlyReport(s, month);
    setBusy("");
    if ("error" in r) return setMsg({ ok: false, text: r.error });
    const parts = [r.made.length ? `Made: ${r.made.map((k) => LABEL[k as ReportKind]).join(", ")}.` : "", r.missing.length ? `Pick an account for: ${r.missing.join(", ")}.` : "", r.failed.length ? `Failed: ${r.failed.join("; ")}` : ""].filter(Boolean);
    setMsg({ ok: !r.failed.length && r.made.length > 0, text: parts.join(" ") || "Nothing to make: turn on at least one source." });
    router.refresh();
  }

  return (
    <section className="card mr-card">
      <div className="mr-head">
        <div>
          <h2>{row.client.name}</h2>
          {row.client.website && <span className="note">{row.client.website}</span>}
        </div>
        <label className="mr-auto">
          <input type="checkbox" checked={s.auto} disabled={!canEdit} onChange={(e) => setS({ ...s, auto: e.target.checked })} />
          Make automatically at month end
        </label>
      </div>

      <div className="mr-sources">
        {SOURCES.map((src) => (
          <div key={src.kind} className={`mr-source${on(src.kind) ? " is-on" : ""}`}>
            <label className="mr-toggle">
              <input type="checkbox" role="switch" checked={on(src.kind)} disabled={!canEdit} onChange={(e) => setS({ ...s, [`include_${src.kind}`]: e.target.checked })} />
              <span className="mr-switch" aria-hidden="true" />
              <b>{src.label}</b>
            </label>
            <select value={s[src.key] ?? ""} disabled={!canEdit || !on(src.kind)} onChange={(e) => setS({ ...s, [src.key]: e.target.value || null })} aria-label={`${src.label} account`}>
              <option value="">Choose account…</option>
              {accounts[src.list].map((a) => <option key={a.id} value={a.id}>{a.name}{src.list === "gsc" ? "" : ` (${a.id})`}</option>)}
            </select>
          </div>
        ))}
      </div>

      {canEdit && (
        <div className="mr-actions">
          {dirty && <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => save()}>{busy === "save" ? "Saving…" : "Save settings"}</button>}
          <span className="mr-gen">
            <input type="month" value={month} max={defaultMonth} onChange={(e) => setMonth(e.target.value)} aria-label="Report month" />
            <button type="button" className="btn-primary" disabled={!!busy || !(s.include_ads || s.include_web || s.include_gsc)} onClick={generate}>
              {busy === "gen" ? "Generating… (about a minute)" : "Generate now"}
            </button>
          </span>
        </div>
      )}
      {msg && <p className={msg.ok ? "note mr-msg" : "field-error"} role="status">{msg.text}</p>}

      {months.length > 0 && (
        <div className="mr-reports">
          {months.map((m) => (
            <div key={m} className="mr-month">
              <span className="mr-month-name">{monthName(m)}</span>
              {row.reports.filter((r) => r.month === m).map((r) => (
                <a key={r.id} className="mr-pdf" href={`/monthly-reports/pdf?id=${r.id}`} target="_blank" rel="noreferrer">{LABEL[r.kind]} PDF</a>
              ))}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
