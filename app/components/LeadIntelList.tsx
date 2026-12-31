"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { SERVICES } from "@/lib/agency-shared";
import { ago, change, inRange, periodRange, PERIODS, type LiClientRow, type Period } from "@/lib/lead-intel-shared";
import { addLeadClient, removeLeadClient } from "../(dashboard)/agency/leads/actions";
import Icon from "./Icon";

async function safe<T>(call: () => Promise<T>): Promise<T | { error: string }> {
  try { return await call(); } catch { return { error: "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and try again." }; }
}

type Option = { id: string; name: string; services: string[] };

export default function LeadIntelList({ clients, available, canManage }: { clients: LiClientRow[]; available: Option[]; canManage: boolean }) {
  const router = useRouter();
  const [removing, setRemoving] = useState("");
  const [removeError, setRemoveError] = useState("");
  const [period, setPeriod] = useState<Period>("month");
  const [find, setFind] = useState("");
  const [adding, setAdding] = useState(false);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    // Opened from the client switcher's "+ Add client": /agency/leads?add=1
    if (canManage && new URLSearchParams(window.location.search).has("add")) { setAdding(true); window.history.replaceState(null, "", window.location.pathname); }
  }, [canManage]);
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => { setNow(Date.now()); router.refresh(); }, 60_000); return () => clearInterval(t); }, [router]);

  const rows = useMemo(() => {
    const r = periodRange(period);
    const q = find.trim().toLowerCase();
    return clients.filter((c) => !q || c.name.toLowerCase().includes(q) || c.services.some((s) => s.toLowerCase().includes(q))).map((c) => {
      const cur = c.times.filter((t) => inRange(t, r.from, r.to)).length;
      const prev = r.label ? c.times.filter((t) => inRange(t, r.prevFrom, r.prevTo)).length : 0;
      const sources = !!c.crm_account || !!c.snippet_seen_at || c.times.length > 0;
      return { c, cur, trend: change(cur, prev, r.label), sources };
    });
  }, [clients, period, find]);

  const status = (row: (typeof rows)[number]) => {
    const { c } = row;
    if (!row.sources) return { text: "○ Set up lead sources", tone: "off" };
    if (c.sync_error) return { text: "◐ Lead source needs attention", tone: "warn" };
    if (c.snippet_seen_at && now && now - Date.parse(c.snippet_seen_at) > 3 * 86_400_000) return { text: "◐ Website snippet quiet for days", tone: "warn" };
    return { text: `● Live · last lead ${now ? ago(c.last_lead, now) : ""}`, tone: "on" };
  };

  return (
    <>
      <section className="card li-list">
        <div className="li-list-head">
          <h2>Clients <span className="muted">({clients.length})</span></h2>
          <div className="li-tools">
            <label className="sr-only" htmlFor="li-find">Search clients</label>
            <input id="li-find" className="li-input" placeholder="Search clients…" value={find} onChange={(e) => setFind(e.target.value)} />
            <label className="li-inline">Leads got
              <select className="li-input" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
                {Object.entries(PERIODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {canManage && <button type="button" className="btn-primary" onClick={() => setAdding(true)}>+ Add client</button>}
          </div>
        </div>
        {removeError && <p className="field-error" role="alert">{removeError}</p>}
        {clients.length ? (
          <div className="ag-table-wrap">
            <table className="ag-table li-table">
              <thead><tr><th className="li-num">Sr no.</th><th>Client name</th><th>Services</th><th className="li-right">Leads got</th>{canManage && <th className="li-right"><span className="sr-only">Remove</span></th>}</tr></thead>
              <tbody>
                {rows.map((row, i) => {
                  const s = status(row);
                  return (
                    <tr key={row.c.id}>
                      <td className="li-num muted">{i + 1}</td>
                      <td>
                        <Link href={`/agency/leads/${row.c.id}`} className="li-client-link">{row.c.name}</Link>
                        <div className={`li-live li-live-${s.tone}`}>{s.text}</div>
                      </td>
                      <td><div className="li-chips">{row.c.services.length ? row.c.services.map((sv) => <span key={sv} className="li-chip">{sv}</span>) : <span className="muted">–</span>}</div></td>
                      <td className="li-right">
                        <b className="li-big">{row.sources ? row.cur : "–"}</b>
                        {row.sources && row.trend.text && <div className={`li-trend li-${row.trend.tone}`}>{row.trend.text}</div>}
                      </td>
                      {canManage && (
                        <td className="li-right">
                          <button type="button" className="btn-secondary btn-small tt-remove" disabled={removing === row.c.id} onClick={async () => {
                            if (!confirm(`Move ${row.c.name} to Trash?\n\nIt disappears from Lead intelligence. You can put it back from Trash with all its leads and orders; only an owner or admin can delete it for good.`)) return;
                            setRemoving(row.c.id); setRemoveError("");
                            let r: { ok: true } | { error: string };
                            try { r = await removeLeadClient(row.c.id, row.c.name); } catch { r = { error: "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and try again." }; }
                            setRemoving("");
                            if ("error" in r) setRemoveError(r.error); else router.refresh();
                          }}>{removing === row.c.id ? "Moving…" : "Move to Trash"}</button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="li-empty">
            <p><b>No clients here yet.</b></p>
            <p className="note">{canManage ? "Click + Add client, choose one of your Agency clients, then connect where their leads come from." : "An owner or admin adds clients here. You'll see the clients you work on."}</p>
          </div>
        )}
      </section>
      {adding && <AddClient options={available} onClose={() => setAdding(false)} onDone={(id) => router.push(`/agency/leads/${id}/sources`)} />}
    </>
  );
}

function AddClient({ options, onClose, onDone }: { options: Option[]; onClose: () => void; onDone: (id: string) => void }) {
  const [client, setClient] = useState("");
  const [services, setServices] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choose = (id: string) => { setClient(id); setServices(options.find((o) => o.id === id)?.services ?? []); };
  const all = [...new Set([...SERVICES, ...services])];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!client) { setError("Choose a client."); return; }
    setBusy(true); setError(null);
    const r = await safe(() => addLeadClient(client, services));
    if ("error" in r) { setError(r.error); setBusy(false); return; }
    onDone(r.id);
  }

  return (
    <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="li-add-title" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="ag-form" onSubmit={submit} noValidate>
        <div className="ag-form-head">
          <h2 id="li-add-title">Add a client to Lead intelligence</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="ag-form-body">
          <label className="ag-field">Client
            <select value={client} onChange={(e) => choose(e.target.value)} autoFocus>
              <option value="">Choose from your Agency clients…</option>
              {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
            <span className="note">{options.length ? "Their name and website come from the Agency dashboard." : "Every Agency client is already here. Add new clients on the "}{!options.length && <Link href="/agency">Agency dashboard</Link>}{!options.length && "."}</span>
          </label>
          <p className="ag-field sl-services-label">Services we run for them</p>
          <div className="ag-toggles">
            {all.map((s) => {
              const on = services.includes(s);
              return <label key={s} className={`ag-toggle${on ? " is-on" : ""}`}><input type="checkbox" checked={on} onChange={() => setServices(on ? services.filter((x) => x !== s) : [...services, s])} />{s}</label>;
            })}
          </div>
          <p className="li-hint">Next you&apos;ll get this client&apos;s lead address and website snippet, and connect GoHighLevel or monday.com.</p>
          {error && <p className="field-error" role="alert">{error}</p>}
        </div>
        <div className="ag-form-foot">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Adding…" : "Add & connect sources →"}</button>
        </div>
      </form>
    </div>
  );
}
