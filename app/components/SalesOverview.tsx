"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { LEAD_SOURCES, LEAD_STAGE, SERVICES, STAGE_CHANCE, type Lead, type LeadInput, type LeadStage, type TeamMember } from "@/lib/agency-shared";
import { changeLeadStage, deleteLead, saveLead } from "../(dashboard)/agency/sales/actions";
import Icon from "./Icon";

// ---- periods ----
type Period = "month" | "last_month" | "quarter" | "year" | "all" | "custom";
const PERIODS: Record<Period, string> = { month: "This month", last_month: "Last month", quarter: "Last 3 months", year: "This year", all: "All time", custom: "Custom dates" };
type Custom = { from: string; to: string }; // yyyy-mm-dd, both days included
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fmtCustom = (v: string) => new Date(`${v}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
type Range = { from: Date; to: Date } | null; // to is exclusive

function rangeOf(p: Period, custom: Custom, now = new Date()): { cur: Range; prev: Range; prevLabel: string } {
  const y = now.getFullYear(), m = now.getMonth();
  if (p === "custom") {
    const from = new Date(`${custom.from}T00:00:00`), to = new Date(`${custom.to}T00:00:00`);
    to.setDate(to.getDate() + 1);
    const days = Math.round((to.getTime() - from.getTime()) / 86_400_000);
    const pFrom = new Date(from); pFrom.setDate(pFrom.getDate() - days);
    return { cur: { from, to }, prev: { from: pFrom, to: from }, prevLabel: `the ${days} day${days === 1 ? "" : "s"} before` };
  }
  const M = (yy: number, mm: number) => new Date(yy, mm, 1);
  if (p === "month") return { cur: { from: M(y, m), to: M(y, m + 1) }, prev: { from: M(y, m - 1), to: M(y, m) }, prevLabel: "last month" };
  if (p === "last_month") return { cur: { from: M(y, m - 1), to: M(y, m) }, prev: { from: M(y, m - 2), to: M(y, m - 1) }, prevLabel: "the month before" };
  if (p === "quarter") return { cur: { from: M(y, m - 2), to: M(y, m + 1) }, prev: { from: M(y, m - 5), to: M(y, m - 2) }, prevLabel: "the 3 months before" };
  if (p === "year") return { cur: { from: M(y, 0), to: M(y + 1, 0) }, prev: { from: M(y - 1, 0), to: M(y, 0) }, prevLabel: "last year" };
  return { cur: null, prev: null, prevLabel: "" };
}
const toDate = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00`) : new Date(v));
const inRange = (v: string | null, r: Range) => !!v && (!r || (toDate(v) >= r.from && toDate(v) < r.to));

// Everything is counted by the month a lead was received in: a lead received in November counts
// its call, proposal and win in November too, even if those were marked later (or the lead was
// added afterwards with an earlier "Received" date).
function counts(leads: Lead[], r: Range) {
  const leadsIn = leads.filter((l) => inRange(l.received_on, r));
  const won = leadsIn.filter((l) => l.stage === "won");
  return {
    leads: leadsIn.length,
    calls: leadsIn.filter((l) => !!l.call_at).length,
    proposals: leadsIn.filter((l) => !!l.proposal_at || l.stage === "won").length,
    won: won.length,
    wonValue: won.reduce((s, l) => s + (l.value ?? 0), 0),
    lost: leadsIn.filter((l) => l.stage === "lost").length,
  };
}
const isOpen = (l: Lead) => l.stage !== "won" && l.stage !== "lost";
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const fmtDay = (d: string | null) => (d ? toDate(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "–");
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

async function safe<T>(call: () => Promise<T>): Promise<T | { error: string }> {
  try { return await call(); } catch { return { error: "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and try again." }; }
}

export default function SalesOverview({ leads, team, meId, isManager, currency }: { leads: Lead[]; team: TeamMember[]; meId: string; isManager: boolean; currency: string }) {
  const router = useRouter();
  const [period, setPeriod] = useState<Period>("month");
  // Custom dates start as this month so far.
  const [custom, setCustom] = useState<Custom>(() => { const d = new Date(); return { from: isoDay(new Date(d.getFullYear(), d.getMonth(), 1)), to: isoDay(d) }; });
  const periodLabel = period === "custom" ? `${fmtCustom(custom.from)} – ${fmtCustom(custom.to)}` : PERIODS[period];
  const setDates = (k: keyof Custom, v: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
    setCustom((c) => {
      const n = { ...c, [k]: v };
      // Keep From on or before To.
      if (n.from > n.to) { if (k === "from") n.to = n.from; else n.from = n.to; }
      return n;
    });
  };
  const [stageFilter, setStageFilter] = useState<LeadStage | "all" | "open">("all");
  const [person, setPerson] = useState("all");
  const [editing, setEditing] = useState<Lead | "new" | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [mounted, setMounted] = useState(false);
  const [, start] = useTransition();
  useEffect(() => setMounted(true), []);
  const byId = useMemo(() => new Map(team.map((t) => [t.id, t])), [team]);

  const money = useMemo(() => {
    let f: Intl.NumberFormat;
    try { f = new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 0 }); } catch { f = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }); }
    return (v: number) => f.format(v);
  }, [currency]);

  // Dates depend on today, so the numbers are worked out in the browser after the page loads.
  // Everything on the page is for the chosen period only (leads received in it, or the step done in it).
  const { cur } = rangeOf(period, custom);
  const now = counts(leads, cur);
  const inPeriod = leads.filter((l) => inRange(l.received_on, cur));
  const open = inPeriod.filter(isOpen);
  const pipeline = open.reduce((s, l) => s + (l.value ?? 0), 0);
  const expected = open.reduce((s, l) => s + (l.value ?? 0) * STAGE_CHANCE[l.stage as keyof typeof STAGE_CHANCE], 0);
  const conversion = pct(now.won, now.leads);
  const acceptance = pct(now.won, now.won + now.lost);

  // Last 6 months: new leads and won deals.
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(); const from = new Date(d.getFullYear(), d.getMonth() - 5 + i, 1); const to = new Date(from.getFullYear(), from.getMonth() + 1, 1);
    const c = counts(leads, { from, to });
    return { label: from.toLocaleDateString("en-GB", { month: "short" }), leads: c.leads, won: c.won };
  });
  const maxMonth = Math.max(1, ...months.map((m) => Math.max(m.leads, m.won)));

  // Sales team performance (owners and admins: everyone; others: themselves).
  const people = team
    .map((p) => {
      const mine = leads.filter((l) => l.owner === p.id);
      const c = counts(mine, cur);
      const openMine = mine.filter((l) => isOpen(l) && inRange(l.received_on, cur));
      return { ...p, ...c, conversion: pct(c.won, c.leads), pipeline: openMine.reduce((s, l) => s + (l.value ?? 0), 0), any: mine.length };
    })
    .filter((p) => p.any && (isManager || p.id === meId))
    .sort((a, b) => b.wonValue - a.wonValue || b.won - a.won || b.leads - a.leads);
  // Star performer: most revenue won in the chosen period (everyone tied at the top; none if ₹0).
  const topRevenue = people[0]?.wonValue ?? 0;
  const isStar = (p: { wonValue: number }) => topRevenue > 0 && p.wonValue === topRevenue;

  const shown = inPeriod.filter((l) =>
    (stageFilter === "all" || (stageFilter === "open" ? isOpen(l) : l.stage === stageFilter)) && (person === "all" || l.owner === person));

  function moveStage(l: Lead, stage: LeadStage) {
    let reason: string | null = null;
    if (stage === "lost") {
      reason = prompt(`Why was "${l.name}" lost? (optional)`) ?? null;
    }
    setNotice(null);
    start(async () => {
      const r = await safe(() => changeLeadStage(l.id, stage, reason));
      if ("error" in r) setNotice({ ok: false, text: r.error });
      router.refresh();
    });
  }
  function remove(l: Lead) {
    if (!confirm(`Remove the lead "${l.name}"? This can't be undone.`)) return;
    start(async () => {
      const r = await safe(() => deleteLead(l.id, l.name));
      setNotice("error" in r ? { ok: false, text: r.error } : { ok: true, text: `Removed "${l.name}".` });
      router.refresh();
    });
  }

  return (
    <>
      <div className="tt-top">
        <label className="sl-period">Period
          <select value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
            {(Object.keys(PERIODS) as Period[]).map((p) => <option key={p} value={p}>{PERIODS[p]}</option>)}
          </select>
          {period === "custom" && (
            <span className="sl-dates">
              <input type="date" aria-label="From" value={custom.from} max={custom.to} onChange={(e) => setDates("from", e.target.value)} />
              <span>to</span>
              <input type="date" aria-label="To" value={custom.to} min={custom.from} onChange={(e) => setDates("to", e.target.value)} />
            </span>
          )}
        </label>
        <button type="button" className="btn-primary" onClick={() => { setNotice(null); setEditing("new"); }}>+ Add lead</button>
      </div>
      {notice && <p className={`tt-notice${notice.ok ? "" : " is-warn"}`} role="status">{notice.text}<button type="button" onClick={() => setNotice(null)} aria-label="Close">✕</button></p>}

      {!mounted ? <div className="card sl-loading" aria-busy="true" /> : (
        <>
          <section className="sl-kpis" aria-label="Are we growing?">
            {([
              ["New leads received", now.leads],
              ["Sales calls completed", now.calls],
              ["Proposals sent", now.proposals],
              ["Proposals accepted", now.won],
            ] as const).map(([label, a]) => (
              <div key={label} className="card ag-kpi sl-kpi">
                <span className="ag-kpi-label">{label}</span>
                <span className="ag-kpi-value">{a}</span>
                <p className="note ag-kpi-sub">{periodLabel}</p>
              </div>
            ))}
          </section>

          <section className="sl-kpis">
            <div className="card ag-kpi sl-kpi">
              <span className="ag-kpi-label">Sales conversion rate</span>
              <span className="ag-kpi-value">{conversion === null ? "–" : `${conversion}%`}</span>
              <p className="note ag-kpi-sub">{now.won} won of {now.leads} new leads{acceptance !== null ? ` · ${acceptance}% of decided deals won` : ""}</p>
            </div>
            <div className="card ag-kpi sl-kpi">
              <span className="ag-kpi-label">Pipeline value</span>
              <span className="ag-kpi-value">{money(pipeline)}</span>
              <p className="note ag-kpi-sub">{open.length} open lead{open.length === 1 ? "" : "s"} (not yet won or lost) · {periodLabel}</p>
            </div>
            <div className="card ag-kpi sl-kpi">
              <span className="ag-kpi-label">Expected revenue</span>
              <span className="ag-kpi-value">{money(expected)}</span>
              <p className="note ag-kpi-sub" title="New lead 10%, call done 25%, proposal sent 50% of the deal value">Open deals × chance of winning at their stage</p>
            </div>
            <div className="card ag-kpi sl-kpi ag-kpi-good">
              <span className="ag-kpi-label">Revenue won</span>
              <span className="ag-kpi-value">{money(now.wonValue)}</span>
              <p className="note ag-kpi-sub">{periodLabel}</p>
            </div>
          </section>

          <section className="sl-row">
            <div className="card ag-panel">
              <h2>Are we growing?</h2>
              <p className="note">New leads and deals won, last 6 months</p>
              <div className="sl-chart" role="img" aria-label={months.map((m) => `${m.label}: ${m.leads} leads, ${m.won} won`).join("; ")}>
                {months.map((m) => (
                  <div key={m.label} className="sl-month">
                    <div className="sl-bars">
                      <span className="sl-bar-leads" style={{ height: `${(m.leads / maxMonth) * 100}%` }}>{m.leads > 0 && <i>{m.leads}</i>}</span>
                      <span className="sl-bar-won" style={{ height: `${(m.won / maxMonth) * 100}%` }}>{m.won > 0 && <i>{m.won}</i>}</span>
                    </div>
                    <span className="sl-month-label">{m.label}</span>
                  </div>
                ))}
              </div>
              <p className="sl-legend"><span><i className="sl-bar-leads" /> New leads</span><span><i className="sl-bar-won" /> Won</span></p>
            </div>
            <div className="card ag-panel">
              <h2>Pipeline by stage</h2>
              <p className="note">Open leads received · {periodLabel}</p>
              <ul className="sl-stages">
                {(["new", "call_done", "proposal_sent"] as const).map((s) => {
                  const ls = open.filter((l) => l.stage === s);
                  const v = ls.reduce((a, l) => a + (l.value ?? 0), 0);
                  return (
                    <li key={s}>
                      <span className={`sl-stage sl-s-${s}`}>{LEAD_STAGE[s]}</span>
                      <span className="sl-stage-n">{ls.length} lead{ls.length === 1 ? "" : "s"}</span>
                      <b>{money(v)}</b>
                    </li>
                  );
                })}
              </ul>
            </div>
          </section>

          {people.length > 0 && (
            <section className="card ag-list">
              <div className="tt-filters"><h2 className="tt-list-title">{isManager ? "Sales team performance" : "Your performance"} <span className="muted">· {periodLabel}</span></h2></div>
              <div className="ag-table-wrap">
                <table className="ag-table sl-table">
                  <thead><tr><th>Salesperson</th><th>New leads</th><th>Calls</th><th>Proposals</th><th>Won</th><th>Conversion</th><th>Revenue won</th><th>Open pipeline</th></tr></thead>
                  <tbody>
                    {people.map((p) => (
                      <tr key={p.id} className={isStar(p) ? "sl-star-row" : undefined}>
                        <td><span className="tt-who"><span className="ag-avatar ag-avatar-sm">{initials(p.name)}</span>{p.name}{isStar(p) && <span className="sl-star" title={`Most revenue won · ${periodLabel}`}>★ Star performer</span>}</span></td>
                        <td>{p.leads}</td><td>{p.calls}</td><td>{p.proposals}</td><td>{p.won}</td>
                        <td>{p.conversion === null ? "–" : `${p.conversion}%`}</td>
                        <td><b>{money(p.wonValue)}</b></td>
                        <td>{money(p.pipeline)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      <section className="card ag-list">
        <div className="tt-filters">
          <h2 className="tt-list-title">Leads <span className="muted">({shown.length}) · {periodLabel}</span></h2>
          <label>Stage
            <select value={stageFilter} onChange={(e) => setStageFilter(e.target.value as LeadStage | "all" | "open")}>
              <option value="all">All stages</option>
              <option value="open">Open (not won or lost)</option>
              {(Object.keys(LEAD_STAGE) as LeadStage[]).map((s) => <option key={s} value={s}>{LEAD_STAGE[s]}</option>)}
            </select>
          </label>
          {isManager && (
            <label>Handled by
              <select value={person} onChange={(e) => setPerson(e.target.value)}>
                <option value="all">Everyone</option>
                {team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          )}
        </div>
        {shown.length === 0 ? (
          <div className="ag-empty">
            <h3>{leads.length ? "No leads match these filters" : "No leads yet"}</h3>
            <p className="note">{leads.length ? "Try another period, stage or person." : "Add every new enquiry as a lead, then move it along: call done, proposal sent, won or lost. The numbers above fill in from here."}</p>
          </div>
        ) : (
          <div className="ag-table-wrap">
            <table className="ag-table sl-table">
              <thead><tr><th>Lead</th><th>Source</th><th>Handled by</th><th>Value</th><th>Stage</th><th>Received</th><th>Expected close</th><th className="ag-actions">Actions</th></tr></thead>
              <tbody>
                {shown.map((l) => {
                  const who = l.owner ? byId.get(l.owner) : null;
                  return (
                    <tr key={l.id}>
                      <td>
                        <b className="ag-name">{l.name}</b>
                        {(l.contact_name || l.contact_email) && <span className="ag-sub muted">{[l.contact_name, l.contact_email].filter(Boolean).join(" · ")}</span>}
                        {l.stage === "lost" && l.lost_reason && <span className="ag-sub sl-lost-reason">Lost: {l.lost_reason}</span>}
                      </td>
                      <td>{l.source ?? <span className="muted">–</span>}</td>
                      <td>{who ? <span className="tt-who"><span className="ag-avatar ag-avatar-sm">{initials(who.name)}</span>{who.name}</span> : <span className="muted">–</span>}</td>
                      <td>{l.value != null ? money(l.value) : <span className="muted">–</span>}</td>
                      <td>
                        <select className={`sl-stage sl-s-${l.stage}`} value={l.stage} onChange={(e) => moveStage(l, e.target.value as LeadStage)} aria-label={`Stage of ${l.name}`}>
                          {(Object.keys(LEAD_STAGE) as LeadStage[]).map((s) => <option key={s} value={s}>{LEAD_STAGE[s]}</option>)}
                        </select>
                      </td>
                      <td className="ag-dates">{fmtDay(l.received_on)}</td>
                      <td className="ag-dates">{fmtDay(l.expected_close)}</td>
                      <td className="ag-actions">
                        <span className="tt-row-actions">
                          <button type="button" className="btn-secondary btn-small" onClick={() => { setNotice(null); setEditing(l); }}>Edit</button>
                          {isManager && <button type="button" className="btn-secondary btn-small tt-remove" onClick={() => remove(l)}>Remove</button>}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing && (
        <LeadForm lead={editing === "new" ? null : editing} team={team} meId={meId} isManager={isManager} currency={currency}
          onClose={() => setEditing(null)} onSaved={(text) => { setEditing(null); setNotice({ ok: true, text }); router.refresh(); }} />
      )}
    </>
  );
}

function LeadForm({ lead, team, meId, isManager, currency, onClose, onSaved }: { lead: Lead | null; team: TeamMember[]; meId: string; isManager: boolean; currency: string; onClose: () => void; onSaved: (text: string) => void }) {
  const [f, setF] = useState<LeadInput>({
    name: lead?.name ?? "", contact_name: lead?.contact_name ?? null, contact_email: lead?.contact_email ?? null, contact_phone: lead?.contact_phone ?? null,
    source: lead?.source ?? null, services: lead?.services ?? [], owner: lead?.owner ?? meId, value: lead?.value ?? null,
    received_on: lead?.received_on ?? todayIso(), expected_close: lead?.expected_close ?? null, notes: lead?.notes ?? null,
  });
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const set = <K extends keyof LeadInput>(k: K, v: LeadInput[K]) => setF((x) => ({ ...x, [k]: v }));
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    start(async () => {
      const r = await safe(() => saveLead(lead?.id ?? null, f));
      if ("error" in r) setError(r.error); else onSaved(lead ? "Lead saved." : "Lead added.");
    });
  }

  return (
    <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="sl-form-title" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="ag-form" onSubmit={submit} noValidate>
        <div className="ag-form-head">
          <h2 id="sl-form-title">{lead ? `Edit ${lead.name}` : "Add a lead"}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="ag-form-body">
          <fieldset>
            <legend>Lead</legend>
            <div className="ag-grid">
              <label className="ag-field">Company or name<input value={f.name} onChange={(e) => set("name", e.target.value)} autoFocus maxLength={160} /></label>
              <label className="ag-field">Where did it come from?
                <select value={f.source ?? ""} onChange={(e) => set("source", e.target.value || null)}>
                  <option value="">Choose…</option>
                  {LEAD_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label className="ag-field">Contact person<input value={f.contact_name ?? ""} onChange={(e) => set("contact_name", e.target.value || null)} /></label>
              <label className="ag-field">Contact email<input type="email" value={f.contact_email ?? ""} onChange={(e) => set("contact_email", e.target.value || null)} /></label>
              <label className="ag-field">Contact phone<input value={f.contact_phone ?? ""} onChange={(e) => set("contact_phone", e.target.value || null)} /></label>
              <label className="ag-field">Lead received on<input type="date" value={f.received_on} onChange={(e) => set("received_on", e.target.value)} /></label>
            </div>
          </fieldset>
          <fieldset>
            <legend>Deal</legend>
            <div className="ag-grid">
              <label className="ag-field">Deal value ({currency})
                <input type="number" min={0} step="any" inputMode="decimal" value={f.value ?? ""} onChange={(e) => set("value", e.target.value === "" ? null : Number(e.target.value))} />
              </label>
              <label className="ag-field">Expected to close by<input type="date" value={f.expected_close ?? ""} onChange={(e) => set("expected_close", e.target.value || null)} /></label>
              {isManager && (
                <label className="ag-field">Handled by
                  <select value={f.owner ?? ""} onChange={(e) => set("owner", e.target.value || null)}>
                    <option value="">Nobody yet</option>
                    {team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </label>
              )}
            </div>
            <p className="ag-field sl-services-label">Services they want</p>
            <div className="ag-toggles">
              {SERVICES.map((s) => {
                const on = f.services.includes(s);
                return (
                  <label key={s} className={`ag-toggle${on ? " is-on" : ""}`}>
                    <input type="checkbox" checked={on} onChange={() => set("services", on ? f.services.filter((x) => x !== s) : [...f.services, s])} />{s}
                  </label>
                );
              })}
            </div>
          </fieldset>
          <label className="ag-field">Notes <span className="muted">(optional)</span>
            <textarea rows={3} value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value || null)} maxLength={2000} />
          </label>
          {error && <p className="field-error" role="alert">{error}</p>}
        </div>
        <div className="ag-form-foot">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : lead ? "Save changes" : "Add lead"}</button>
        </div>
      </form>
    </div>
  );
}
