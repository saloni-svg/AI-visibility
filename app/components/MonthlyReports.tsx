"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ReportKind, ReportSettings, SavedReport } from "@/lib/monthly-report";
import ReportEditor from "./ReportEditor";
import { connectLeadSourceAction, disconnectGoogleBusinessAgency, disconnectLeadSourceAction, generateMonthlyReport, saveReportSettings } from "../(dashboard)/monthly-reports/actions";

type Account = { id: string; name: string };
type Lists = "ads" | "ga4" | "gsc" | "gmb" | "meta" | "leads";
type AccountKey = "gmb_account" | "gsc_account" | "ga4_account" | "ads_account" | "meta_account" | "leads_account";
type RowData = { client: { id: string; name: string; website: string | null }; settings: ReportSettings; saved: boolean; reports: SavedReport[] };
// The report sections, in report order. Data sources need a Windsor.ai account; the others work
// from the client's website (Keyword.com ranks, RyzeIQ AI visibility) or from the other sections.
// Windsor.ai's name for each data source (its connect page: onboard.windsor.ai?datasource=…).
const WINDSOR_SOURCE: Record<Exclude<Lists, "leads">, string> = { gmb: "google_my_business", gsc: "searchconsole", ga4: "googleanalytics4", ads: "google_ads", meta: "facebook" };
const SOURCES: { kind: ReportKind; label: string; key?: AccountKey; list?: Lists; hint?: string }[] = [
  { kind: "gmb", label: "GMB (Google Business Profile)", key: "gmb_account", list: "gmb" },
  { kind: "gsc", label: "Google Search Console", key: "gsc_account", list: "gsc" },
  { kind: "web", label: "GA4", key: "ga4_account", list: "ga4" },
  { kind: "ads", label: "Google Ads", key: "ads_account", list: "ads" },
  { kind: "meta", label: "Meta Ads", key: "meta_account", list: "meta" },
  { kind: "leads", label: "Lead analysis", key: "leads_account", list: "leads" },
  { kind: "ranks", label: "Keyword Rank Report", hint: "From Keyword.com tracking for the client's website." },
  { kind: "ai", label: "AI Insights", hint: "AI search visibility (ChatGPT, Gemini, Perplexity, AI Overview) from RyzeIQ checks." },
  { kind: "recs", label: "Observations & Recommendations", hint: "Written from the sections above for the same month." },
];
const LABEL: Record<ReportKind, string> = { gmb: "GMB", gsc: "Search Console", web: "GA4", ads: "Google Ads", meta: "Meta Ads", leads: "Lead analysis", ranks: "Keyword Rank", recs: "Observations & Recommendations", ai: "AI Insights" };
const ORDER: ReportKind[] = SOURCES.map((x) => x.kind);
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

type Gbp = { logins: { id: string; email: string | null }[]; error: string | null; just: boolean; flash: string | null };
const GBP_CONNECT = "/google/connect?kind=gbp_agency";

export default function MonthlyReports({ rows, accounts, accountsError, canEdit, canConnect = canEdit, defaultMonth, gbp, leads }: {
  rows: RowData[]; accounts: Record<Lists, Account[]>; accountsError: string | null; canEdit: boolean; canConnect?: boolean; defaultMonth: string; gbp: Gbp; leads: LeadsInfo;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  async function disconnect(l: { id: string; email: string | null }) {
    if (!confirm(`Disconnect ${l.email ?? "this Google account"}? Clients whose GMB location only this account can see will need it connected again.`)) return;
    setBusy(l.id);
    await disconnectGoogleBusinessAgency(l.id, l.email).catch(() => null);
    setBusy("");
    router.refresh();
  }
  const connected = gbp.logins.length > 0;
  const gbpBar = canConnect && (
    <section className={`card mr-gbp${connected ? " is-on" : ""}`}>
      <div className="mr-gbp-text">
        <b>Google Business Profile (GMB)</b>
        <p className="note">
          {connected
            ? "Every location these Google accounts own or manage can be chosen in a client's GMB section. Add another account if some clients' profiles are managed by a different Google account."
            : "Sign in with the Google account that owns or manages your clients' Business Profiles to choose their locations below. You can add more than one account. No Windsor.ai needed."}
        </p>
        {connected && (
          <ul className="mr-gbp-logins">
            {gbp.logins.map((l) => (
              <li key={l.id}>
                <span className="mr-gbp-dot" aria-hidden="true" />
                <b>{l.email ?? "Google account"}</b>
                <button type="button" className="mr-gbp-remove" onClick={() => disconnect(l)} disabled={busy === l.id}>{busy === l.id ? "Disconnecting…" : "Disconnect"}</button>
              </li>
            ))}
          </ul>
        )}
        {gbp.just && <p className="note mr-gbp-ok">Connected. Choose each client&apos;s location in their GMB section and click Save settings.</p>}
        {(gbp.flash || gbp.error) && <p className="field-error">{gbp.flash ?? gbp.error}</p>}
      </div>
      <div className="mr-gbp-actions">
        <a className="btn-primary btn-small" href={GBP_CONNECT}>{connected ? "+ Add another Google account" : "Connect Google Business Profile"}</a>
      </div>
    </section>
  );
  if (!rows.length) return <section className="card empty-state"><h2>No clients yet</h2><p className="note">Add clients in the Agency dashboard first.</p></section>;
  return (
    <>
      {gbpBar}
      {canConnect && <LeadSourcesBar info={leads} />}
      {accountsError && <p className="field-error">Couldn&apos;t load all Windsor.ai accounts: {accountsError}</p>}
      <div className="mr-list">
        {rows.map((r) => <ClientReport key={r.client.id} row={r} accounts={accounts} canEdit={canEdit} defaultMonth={defaultMonth} />)}
      </div>
    </>
  );
}

function ClientReport({ row, accounts, canEdit, defaultMonth }: { row: RowData; accounts: Record<Lists, Account[]>; canEdit: boolean; defaultMonth: string }) {
  const router = useRouter();
  // Sections whose source has no connected account start switched off.
  const [s, setS] = useState<ReportSettings>(() => {
    const x = { ...row.settings };
    for (const src of SOURCES) if (src.list && !accounts[src.list].length) x[`include_${src.kind}`] = false;
    return x;
  });
  const [month, setMonth] = useState(defaultMonth);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "gen">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = JSON.stringify(s) !== JSON.stringify(row.settings) || !row.saved;
  const on = (k: ReportKind) => s[`include_${k}`];
  // A data source with no account connected in Windsor.ai can't be switched on.
  const noAccounts = (src: (typeof SOURCES)[number]) => !!src.list && !accounts[src.list].length;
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
    const parts = [r.made.length ? `Report for ${monthName(month)} is ready (${r.made.length} section${r.made.length > 1 ? "s" : ""}). Download it below.` : "",
      r.missing.length ? `Choose an account for ${r.missing.join(", ")} to include it.` : "", r.failed.length ? `Couldn't make: ${r.failed.join("; ")}` : ""].filter(Boolean);
    setMsg({ ok: !r.failed.length && r.made.length > 0, text: parts.join(" ") || "Nothing to make: switch on at least one section." });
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
              <input type="checkbox" role="switch" checked={on(src.kind) && !noAccounts(src)} disabled={!canEdit || noAccounts(src)} onChange={(e) => setS({ ...s, [`include_${src.kind}`]: e.target.checked })} />
              <span className="mr-switch" aria-hidden="true" />
              <b>{src.label}</b>
            </label>
            {src.key && src.list ? (
              accounts[src.list].length ? (
                <select value={s[src.key] ?? ""} disabled={!canEdit || !on(src.kind)} onChange={(e) => setS({ ...s, [src.key!]: e.target.value || null })} aria-label={`${src.label} account`}>
                  <option value="">Choose account…</option>
                  {accounts[src.list].map((a) => <option key={a.id} value={a.id}>{a.name}{src.list === "gsc" || src.list === "leads" || a.id.startsWith("gbp:") ? "" : ` (${a.id})`}</option>)}
                </select>
              ) : (
                src.list === "leads" ? (
                  <span className="note mr-hint">
                    {canEdit ? <>Connect GoHighLevel or monday.com under <a href="#lead-sources">Lead analysis</a> at the top of this page.</> : "Ask an owner or admin to connect GoHighLevel or monday.com."}
                  </span>
                ) : src.list === "gmb" ? (
                  <span className="note mr-hint">
                    No locations yet.{" "}
                    {canEdit ? <a href={GBP_CONNECT}>Connect Google Business Profile</a> : "Ask an owner or admin to connect Google Business Profile"}
                    {" "}(or <a href={`https://onboard.windsor.ai?datasource=${WINDSOR_SOURCE.gmb}`} target="_blank" rel="noopener noreferrer">Windsor.ai ↗</a>).
                  </span>
                ) : <span className="note mr-hint">
                  No {src.label} accounts connected in Windsor.ai yet.{" "}
                  <a href={`https://onboard.windsor.ai?datasource=${WINDSOR_SOURCE[src.list as Exclude<Lists, "leads">]}`} target="_blank" rel="noopener noreferrer">Connect in Windsor.ai ↗</a>
                  {" "}then reload this page.
                </span>
              )
            ) : <span className="note mr-hint">{src.hint}{(src.kind === "ranks" || src.kind === "ai") && !row.client.website ? " Add the client's website first." : ""}</span>}
          </div>
        ))}
      </div>

      {canEdit && (
        <div className="mr-actions">
          {dirty && <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => save()}>{busy === "save" ? "Saving…" : "Save settings"}</button>}
          <span className="mr-gen">
            <input type="month" value={month} max={defaultMonth} onChange={(e) => setMonth(e.target.value)} aria-label="Report month" />
            <button type="button" className="btn-primary" disabled={!!busy || !ORDER.some((k) => s[`include_${k}`])} onClick={generate}>
              {busy === "gen" ? "Generating… (1–2 minutes)" : "Generate now"}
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
              <a className="mr-pdf mr-pdf-main" href={`/monthly-reports/pdf?client=${row.client.id}&month=${m}`} target="_blank" rel="noreferrer">Download report (PDF)</a>
              {canEdit && <button type="button" className="btn-secondary btn-small mr-edit" onClick={() => setEditing(m)}>Edit report</button>}
              <span className="note">{row.reports.filter((r) => r.month === m && s[`include_${r.kind}`]).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)).map((r) => LABEL[r.kind]).join(" · ")}</span>
            </div>
          ))}
        </div>
      )}
      {editing && <ReportEditor clientId={row.client.id} clientName={row.client.name} month={editing} monthLabel={monthName(editing)} onClose={() => setEditing(null)} />}
    </section>
  );
}

// ---- Lead analysis: GoHighLevel sub-accounts and monday.com accounts, connected once for all clients ----
type LeadsInfo = { connections: { id: string; provider: "ghl" | "monday"; name: string }[]; error: string | null };
const PROVIDER = { ghl: "GoHighLevel", monday: "monday.com" } as const;

function LeadSourcesBar({ info }: { info: LeadsInfo }) {
  const router = useRouter();
  const [form, setForm] = useState<"" | "ghl" | "monday">("");
  const [f, setF] = useState({ token: "", locationId: "", name: "" });
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const on = info.connections.length > 0;

  function open(p: "ghl" | "monday") { setForm(form === p ? "" : p); setF({ token: "", locationId: "", name: "" }); setMsg(null); }
  async function connect() {
    if (!form) return;
    setBusy("connect"); setMsg(null);
    const r = await connectLeadSourceAction({ provider: form, token: f.token, locationId: f.locationId, name: f.name })
      .catch(() => ({ error: "This page is out of date. Reload it and try again." }));
    setBusy("");
    if ("error" in r) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: true, text: `Connected ${r.name}. Choose it in the client's Lead analysis section and click Save settings.` });
    setForm(""); router.refresh();
  }
  async function remove(c: LeadsInfo["connections"][number]) {
    if (!confirm(`Disconnect ${PROVIDER[c.provider]} · ${c.name}? Clients using it will need another lead source.`)) return;
    setBusy(c.id);
    await disconnectLeadSourceAction(c.id, c.name).catch(() => null);
    setBusy(""); router.refresh();
  }

  return (
    <section id="lead-sources" className={`card mr-gbp${on ? " is-on" : ""}`}>
      <div className="mr-gbp-text">
        <b>Lead analysis (GoHighLevel / monday.com)</b>
        <p className="note">
          {on ? "Choose each client's sub-account or board in their Lead analysis section. Add as many as you need."
            : "Connect each client's GoHighLevel sub-account, or your monday.com account, to add a Lead analysis section to their reports."}
        </p>
        {on && (
          <ul className="mr-gbp-logins">
            {info.connections.map((c) => (
              <li key={c.id}>
                <span className="mr-gbp-dot" aria-hidden="true" />
                <b>{PROVIDER[c.provider]} · {c.name}</b>
                <button type="button" className="mr-gbp-remove" onClick={() => remove(c)} disabled={busy === c.id}>{busy === c.id ? "Disconnecting…" : "Disconnect"}</button>
              </li>
            ))}
          </ul>
        )}
        {form && (
          <div className="mr-lead-form">
            {form === "ghl" ? (
              <>
                <p className="note">In the client&apos;s GoHighLevel sub-account: <b>Settings → Private Integrations → Create new integration</b>. Tick the scopes <b>View Contacts</b>, <b>View Opportunities</b> and <b>View Locations</b>, then copy the key. The Location ID is in <b>Settings → Business Profile</b>.</p>
                <label>Private Integration key<input type="password" autoComplete="off" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} placeholder="pit-…" /></label>
                <label>Location ID<input value={f.locationId} onChange={(e) => setF({ ...f, locationId: e.target.value })} placeholder="e.g. ve9EPM428h8vShlRW1KT" /></label>
                <label>Client name <span className="note">(optional, read from GoHighLevel)</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
              </>
            ) : (
              <>
                <p className="note">In monday.com: click your profile picture → <b>Developers → My access tokens</b>, then copy the token. One connection covers every board you can see; each client then picks their leads board.</p>
                <label>monday.com API token<input type="password" autoComplete="off" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} /></label>
              </>
            )}
            <div className="mr-lead-form-actions">
              <button type="button" className="btn-secondary btn-small" onClick={() => setForm("")} disabled={busy === "connect"}>Cancel</button>
              <button type="button" className="btn-primary btn-small" onClick={connect} disabled={busy === "connect" || !f.token.trim()}>{busy === "connect" ? "Checking…" : "Connect"}</button>
            </div>
          </div>
        )}
        {msg && <p className={msg.ok ? "note mr-gbp-ok" : "field-error"}>{msg.text}</p>}
        {info.error && <p className="field-error">{info.error}</p>}
      </div>
      <div className="mr-gbp-actions mr-lead-buttons">
        <button type="button" className="btn-primary btn-small" onClick={() => open("ghl")}>+ Connect GoHighLevel</button>
        <button type="button" className="btn-secondary btn-small" onClick={() => open("monday")}>+ Connect monday.com</button>
      </div>
    </section>
  );
}
