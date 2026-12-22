"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { CLIENT_STATUS, HEALTH, SERVICES, type AgencyClient, type ClientInput, type ClientStatus, type Health, type TeamMember } from "@/lib/agency-shared";
import { changeClientHealth, removeClient, saveClient, shareClient } from "../(dashboard)/agency/actions";
import AgencyInsights from "./AgencyInsights";
import Icon from "./Icon";
import { HBars, StackRows } from "./MiniCharts";

// A server call that fails outright (usually: RyzeIQ was updated while this page was open) returns
// a message instead of leaving the button stuck on "Saving…".
async function safe<T>(call: () => Promise<T>): Promise<T | { error: string }> {
  try { return await call(); } catch { return { error: "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and try again." }; }
}

const HEALTH_COLOR: Record<Health, string> = { healthy: "var(--good)", attention: "#d99a00", at_risk: "var(--bad)" };
const STATUS_PILL: Record<ClientStatus, string> = { active: "ag-pill-active", on_hold: "ag-pill-hold", ended: "ag-pill-ended" };
const DAY = 86_400_000;
const today = () => new Date(new Date().toDateString()).getTime();
const fmtDate = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "–");
const daysLeft = (end: string | null) => (end ? Math.round((new Date(`${end}T00:00:00`).getTime() - today()) / DAY) : null);
const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

const EMPTY: ClientInput = {
  name: "", website: null, contact_name: null, contact_email: null, contact_phone: null, location: null,
  status: "active", health: "healthy", services: [], team: [], start_date: null, end_date: null, notes: null,
};

type ShareTarget = { id: string; name: string; client_ids: string[] };

// viewOnly: team members in Client overview (clients shared with them; no editing).
// shareWith / shareIds: Client overview › Share (team members to share with; clients I may share).
export default function AgencyDashboard({ clients, team, meId, canAdd, editIds = [], mine = false, viewOnly = false, shareWith = [], shareIds = [] }: { clients: AgencyClient[]; team: TeamMember[]; meId: string; canAdd: boolean; editIds?: string[]; mine?: boolean; viewOnly?: boolean; shareWith?: ShareTarget[]; shareIds?: string[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<AgencyClient | "new" | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<ClientStatus | "all">("active"); // active clients first; "All statuses" shows the rest
  const [health, setHealth] = useState<Health | "all">("all");
  const [service, setService] = useState("all");
  const [member, setMember] = useState("all");
  const [error, setError] = useState("");
  const [, start] = useTransition();
  const byId = useMemo(() => new Map(team.map((t) => [t.id, t])), [team]);
  const canEdit = (c: AgencyClient) => !viewOnly && (canAdd || c.team.includes(meId) || editIds.includes(c.id));
  const [targets, setTargets] = useState<ShareTarget[]>(shareWith);
  const [notice, setNotice] = useState("");
  useEffect(() => setTargets(shareWith), [shareWith]);

  // ---- numbers ----
  const active = clients.filter((c) => c.status === "active");
  const ending = active.filter((c) => { const d = daysLeft(c.end_date); return d !== null && d >= 0 && d <= 30; });
  const serviceCounts = [...SERVICES, ...new Set(clients.flatMap((c) => c.services).filter((s) => !(SERVICES as readonly string[]).includes(s)))]
    .map((s) => ({ label: s, value: active.filter((c) => c.services.includes(s)).length })).filter((x) => x.value).sort((a, b) => b.value - a.value);
  const workload = team.map((t) => ({ label: t.name, value: active.filter((c) => c.team.includes(t.id)).length })).filter((x) => x.value).sort((a, b) => b.value - a.value);

  const shown = clients.filter((c) =>
    (status === "all" || c.status === status) && (health === "all" || c.health === health) &&
    (service === "all" || c.services.includes(service)) && (member === "all" || c.team.includes(member)) &&
    (!q.trim() || [c.name, c.website, c.contact_name, c.contact_email, c.location].some((v) => v?.toLowerCase().includes(q.trim().toLowerCase()))));

  function quickHealth(c: AgencyClient, h: Health) {
    setError("");
    start(async () => {
      const r = await safe(() => changeClientHealth(c.id, h));
      if ("error" in r) setError(r.error);
      router.refresh();
    });
  }

  return (
    <>
      <section className="ag-kpis">
        <Kpi icon="users" label="Total clients" value={clients.length} sub={`${active.length} active · ${clients.filter((c) => c.status === "on_hold").length} on hold · ${clients.filter((c) => c.status === "ended").length} ended`} onClick={() => { setStatus("all"); setHealth("all"); }} />
        <Kpi icon="check" label="Healthy" value={clients.filter((c) => c.health === "healthy" && c.status !== "ended").length} sub="Going well" tone="good" onClick={() => setHealth("healthy")} />
        <Kpi icon="alert" label="Needs attention" value={clients.filter((c) => c.health === "attention" && c.status !== "ended").length} sub="Clients to look at first" tone="warn" onClick={() => setHealth("attention")} />
        <Kpi icon="pulse" label="At risk" value={clients.filter((c) => c.health === "at_risk" && c.status !== "ended").length} sub="Could be lost" tone="bad" onClick={() => setHealth("at_risk")} />
        <Kpi icon="list" label="Ending in 30 days" value={ending.length} sub={ending.length ? ending.slice(0, 2).map((c) => c.name).join(", ") : "No contracts ending soon"} />
      </section>

      {clients.length > 0 && (
        <section className="ag-charts">
          <div className="card ag-panel">
            <h2>Project health</h2>
            <p className="note">Active and on-hold clients.</p>
            <StackRows
              keys={(Object.keys(HEALTH) as Health[]).map((h) => ({ key: h, label: HEALTH[h], color: HEALTH_COLOR[h] }))}
              rows={(["active", "on_hold"] as ClientStatus[]).map((s) => ({
                label: CLIENT_STATUS[s],
                parts: Object.fromEntries((Object.keys(HEALTH) as Health[]).map((h) => [h, clients.filter((c) => c.status === s && c.health === h).length])),
              }))} />
          </div>
          <div className="card ag-panel">
            <h2>Active clients by service</h2>
            <p className="note">How many active clients use each service.</p>
            {serviceCounts.length ? <HBars rows={serviceCounts.slice(0, 7)} color="var(--c1)" /> : <p className="note">No services added yet.</p>}
          </div>
          <div className="card ag-panel">
            <h2>Team workload</h2>
            <p className="note">Active clients per person.</p>
            {workload.length ? <HBars rows={workload.slice(0, 7)} /> : <p className="note">Nobody assigned yet.</p>}
          </div>
        </section>
      )}

      {clients.length > 0 && <AgencyInsights clients={clients} mine={mine} />}

      <section className="card ag-list">
        <div className="ag-list-head">
          <h2>Clients <span className="muted">({shown.length}{shown.length !== clients.length ? ` of ${clients.length}` : ""})</span></h2>
          {canAdd && <button type="button" className="btn-primary" onClick={() => setEditing("new")}>+ Add client</button>}
        </div>
        <div className="ag-filters">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clients, websites, contacts…" aria-label="Search clients" />
          <select value={status} onChange={(e) => setStatus(e.target.value as ClientStatus | "all")} aria-label="Client status">
            <option value="all">All statuses</option>
            {(Object.keys(CLIENT_STATUS) as ClientStatus[]).map((s) => <option key={s} value={s}>{CLIENT_STATUS[s]}</option>)}
          </select>
          <select value={health} onChange={(e) => setHealth(e.target.value as Health | "all")} aria-label="Project status">
            <option value="all">All project statuses</option>
            {(Object.keys(HEALTH) as Health[]).map((h) => <option key={h} value={h}>{HEALTH[h]}</option>)}
          </select>
          <select value={service} onChange={(e) => setService(e.target.value)} aria-label="Service">
            <option value="all">All services</option>
            {[...new Set([...SERVICES, ...clients.flatMap((c) => c.services)])].map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select value={member} onChange={(e) => setMember(e.target.value)} aria-label="Team member">
            <option value="all">Whole team</option>
            {team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        {error && <p className="field-error ag-pad" role="alert">{error}</p>}
        {notice && <p className="ag-pad ag-share-notice" role="status">{notice} <button type="button" className="link-btn" onClick={() => setNotice("")}>Dismiss</button></p>}

        {clients.length === 0 ? (
          <div className="ag-empty">
            <span className="empty-icon"><Icon name="users" size={22} /></span>
            <h3>No clients yet</h3>
            <p className="note">{canAdd ? "Add your first client to start tracking services, team and project status." : "An owner or admin can add clients."}</p>
            {canAdd && <button type="button" className="btn-primary" onClick={() => setEditing("new")}>+ Add client</button>}
          </div>
        ) : shown.length === 0 ? (
          <p className="note ag-pad">No clients match these filters.</p>
        ) : (
          <div className="ag-table-wrap">
            <table className="ag-table">
              <thead>
                <tr><th>Client</th><th>Status</th><th>Project status</th><th>Services</th><th>Team</th><th>Contract</th><th aria-label="Actions" /></tr>
              </thead>
              <tbody>
                {shown.map((c) => {
                  const left = daysLeft(c.end_date);
                  return (
                    <tr key={c.id}>
                      <td>
                        <b className="ag-name">{c.name}</b>
                        {c.website && <a href={`https://${c.website}`} target="_blank" rel="noreferrer" className="url ag-sub">{c.website}</a>}
                        {(c.contact_name || c.contact_email || c.contact_phone) && (
                          <span className="ag-sub ag-contact">{[c.contact_name, c.contact_email, c.contact_phone].filter(Boolean).join(" · ")}</span>
                        )}
                      </td>
                      <td><span className={`ag-pill ${STATUS_PILL[c.status]}`}>{CLIENT_STATUS[c.status]}</span></td>
                      <td>
                        {canEdit(c) ? (
                          <select className={`ag-health ag-health-${c.health}`} value={c.health} onChange={(e) => quickHealth(c, e.target.value as Health)} aria-label={`Project status for ${c.name}`}>
                            {(Object.keys(HEALTH) as Health[]).map((h) => <option key={h} value={h}>{HEALTH[h]}</option>)}
                          </select>
                        ) : <span className={`ag-health ag-health-${c.health} ag-health-static`}>{HEALTH[c.health]}</span>}
                      </td>
                      <td><span className="ag-chips">{c.services.length ? c.services.map((s) => <span key={s} className="ag-chip">{s}</span>) : <span className="muted">–</span>}</span></td>
                      <td>
                        <span className="ag-team">
                          {c.team.length ? c.team.map((id) => byId.get(id)).filter(Boolean).map((t) => <span key={t!.id} className="ag-avatar" title={`${t!.name} (${t!.email})`}>{initials(t!.name)}</span>) : <span className="muted">–</span>}
                        </span>
                      </td>
                      <td className="ag-dates">
                        <span>{fmtDate(c.start_date)} → {fmtDate(c.end_date)}</span>
                        {left !== null && c.status !== "ended" && (
                          <span className={`ag-left ${left < 0 ? "is-over" : left <= 30 ? "is-soon" : ""}`}>{left < 0 ? `Ended ${-left} days ago` : left === 0 ? "Ends today" : `${left} days left`}</span>
                        )}
                      </td>
                      <td className="ag-actions">
                        <span className="ag-row-actions">
                          {shareIds.includes(c.id) && (
                            <ClientShare client={c} targets={targets} onError={setError}
                              onDone={(ids, text) => { setTargets((x) => x.map((p) => ({ ...p, client_ids: ids.includes(p.id) ? [...new Set([...p.client_ids, c.id])] : p.client_ids.filter((id) => id !== c.id) }))); setNotice(text); }} />
                          )}
                          {canEdit(c) && <button type="button" className="btn-secondary btn-small" onClick={() => setEditing(c)}>Edit</button>}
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
        <ClientForm
          client={editing === "new" ? null : editing}
          team={team}
          canAdd={canAdd}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); router.refresh(); }}
        />
      )}
    </>
  );
}

// "Share" on a client: tick the team members who should see it in their Client overview.
function ClientShare({ client, targets, onDone, onError }: { client: AgencyClient; targets: ShareTarget[]; onDone: (ids: string[], text: string) => void; onError: (text: string) => void }) {
  const box = useRef<HTMLDetailsElement>(null);
  const current = targets.filter((p) => p.client_ids.includes(client.id)).map((p) => p.id);
  const [picked, setPicked] = useState<string[]>(current);
  const [find, setFind] = useState("");
  const [busy, start] = useTransition();
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current?.open && !box.current.contains(e.target as Node)) box.current.open = false; };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const q = find.trim().toLowerCase();
  const shown = q ? targets.filter((p) => p.name.toLowerCase().includes(q)) : targets;
  const changed = picked.length !== current.length || picked.some((id) => !current.includes(id));
  function save() {
    start(async () => {
      const r = await safe(() => shareClient(client.id, picked));
      if ("error" in r) return onError(r.error);
      if (box.current) box.current.open = false;
      const names = targets.filter((p) => r.ids.includes(p.id)).map((p) => p.name);
      onDone(r.ids, names.length ? `${client.name} is now shared with ${names.join(", ")}.` : `${client.name} is no longer shared with anyone.`);
    });
  }
  return (
    <details className="ag-share" ref={box} onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) setPicked(current); }}>
      <summary className="btn-secondary btn-small">{current.length ? `Shared (${current.length})` : "Share"}</summary>
      <div className="ag-share-box">
        <p className="ag-share-title">Share {client.name} with</p>
        {targets.length > 8 && <input className="ag-share-find" type="search" placeholder="Search people" value={find} onChange={(e) => setFind(e.target.value)} />}
        <div className="ag-share-list">
          {shown.map((p) => (
            <label key={p.id}>
              <input type="checkbox" checked={picked.includes(p.id)} onChange={() => setPicked((x) => (x.includes(p.id) ? x.filter((y) => y !== p.id) : [...x, p.id]))} /> {p.name}
            </label>
          ))}
          {!targets.length && <p className="note">No team members yet.</p>}
        </div>
        <p className="note ag-share-note">They&apos;ll see this client in their Client overview (view only).</p>
        <div className="ag-share-foot">
          <button type="button" className="btn-primary btn-small" disabled={busy || !changed} onClick={save}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </details>
  );
}

function Kpi({ icon, label, value, sub, tone, onClick }: { icon: Parameters<typeof Icon>[0]["name"]; label: string; value: number; sub: string; tone?: "good" | "bad" | "warn"; onClick?: () => void }) {
  return (
    <button type="button" className={`card ag-kpi${tone ? ` ag-kpi-${tone}` : ""}`} onClick={onClick} disabled={!onClick}>
      <span className="ag-kpi-icon"><Icon name={icon} size={17} /></span>
      <span className="ag-kpi-label">{label}</span>
      <span className="ag-kpi-value">{value}</span>
      <span className="note ag-kpi-sub">{sub}</span>
    </button>
  );
}

function ClientForm({ client, team, canAdd, onClose, onSaved }: { client: AgencyClient | null; team: TeamMember[]; canAdd: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<ClientInput>(client ? { ...EMPTY, ...client } : EMPTY);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A problem with one field shows under that field (and the cursor jumps there), not at the bottom.
  const [bad, setBad] = useState<{ field: BadField; msg: string } | null>(null);
  const set = <K extends keyof ClientInput>(k: K, v: ClientInput[K]) => { setF((x) => ({ ...x, [k]: v })); if (bad?.field === k) setBad(null); };
  const errFor = (k: BadField) => (bad?.field === k ? bad.msg : undefined);
  const toggle = (k: "services" | "team", v: string) => setF((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setBad(null);
    const show = (msg: string) => {
      const field = fieldOf(msg);
      if (!field) return setError(msg);
      setBad({ field, msg });
      const el = document.getElementById(`ag-f-${field}`);
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      el?.focus({ preventScroll: true });
    };
    const email = (f.contact_email ?? "").trim();
    if (!f.name.trim()) return show("Enter the client's name.");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return show("The contact email doesn't look right.");
    if (f.start_date && f.end_date && f.end_date < f.start_date) return show("The end date is before the start date.");
    setBusy(true);
    const r = await safe(() => saveClient(client?.id ?? null, f));
    setBusy(false);
    if ("error" in r) return show(r.error);
    onSaved();
  }
  async function remove() {
    if (!client || !confirm(`Remove ${client.name} from the agency dashboard? This can't be undone.`)) return;
    setBusy(true);
    const r = await safe(() => removeClient(client.id, client.name));
    setBusy(false);
    if ("error" in r) return setError(r.error);
    onSaved();
  }
  const services = [...new Set([...SERVICES, ...f.services])];

  return (
    <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="ag-form-title" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="ag-form" onSubmit={submit} noValidate>
        <div className="ag-form-head">
          <h2 id="ag-form-title">{client ? `Edit ${client.name}` : "Add client"}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="ag-form-body">
          <fieldset>
            <legend>Client details</legend>
            <div className="ag-grid">
              <Field label="Client name *" error={errFor("name")}><input id="ag-f-name" value={f.name} onChange={(e) => set("name", e.target.value)} required autoFocus aria-invalid={!!errFor("name")} /></Field>
              <Field label="Website"><input value={f.website ?? ""} onChange={(e) => set("website", e.target.value)} placeholder="example.com" /></Field>
              <Field label="Contact person"><input value={f.contact_name ?? ""} onChange={(e) => set("contact_name", e.target.value)} /></Field>
              <Field label="Contact email" error={errFor("contact_email")}><input id="ag-f-contact_email" aria-invalid={!!errFor("contact_email")} type="email" value={f.contact_email ?? ""} onChange={(e) => set("contact_email", e.target.value)} /></Field>
              <Field label="Contact phone"><input value={f.contact_phone ?? ""} onChange={(e) => set("contact_phone", e.target.value)} /></Field>
              <Field label="Location"><input value={f.location ?? ""} onChange={(e) => set("location", e.target.value)} placeholder="City, country" /></Field>
            </div>
          </fieldset>

          <fieldset>
            <legend>Status and contract</legend>
            <div className="ag-grid">
              <Field label="Client status">
                <select value={f.status} onChange={(e) => set("status", e.target.value as ClientStatus)}>
                  {(Object.keys(CLIENT_STATUS) as ClientStatus[]).map((s) => <option key={s} value={s}>{CLIENT_STATUS[s]}</option>)}
                </select>
              </Field>
              <Field label="Project status">
                <select value={f.health} onChange={(e) => set("health", e.target.value as Health)}>
                  {(Object.keys(HEALTH) as Health[]).map((h) => <option key={h} value={h}>{HEALTH[h]}</option>)}
                </select>
              </Field>
              <Field label="Start date"><input type="date" value={f.start_date ?? ""} onChange={(e) => set("start_date", e.target.value || null)} /></Field>
              <Field label="End date" error={errFor("end_date")}><input id="ag-f-end_date" aria-invalid={!!errFor("end_date")} type="date" value={f.end_date ?? ""} min={f.start_date ?? undefined} onChange={(e) => set("end_date", e.target.value || null)} /></Field>
            </div>
          </fieldset>

          <fieldset>
            <legend>Services</legend>
            <div className="ag-toggles">
              {services.map((s) => (
                <label key={s} className={`ag-toggle${f.services.includes(s) ? " is-on" : ""}`}>
                  <input type="checkbox" checked={f.services.includes(s)} onChange={() => toggle("services", s)} />{s}
                </label>
              ))}
            </div>
            <div className="ag-custom">
              <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Other service…" aria-label="Other service"
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (custom.trim()) { toggle("services", custom.trim()); setCustom(""); } } }} />
              <button type="button" className="btn-secondary btn-small" disabled={!custom.trim()} onClick={() => { toggle("services", custom.trim()); setCustom(""); }}>Add</button>
            </div>
          </fieldset>

          <fieldset>
            <legend>Team assigned{!canAdd && <span className="muted"> (only owners and admins can change this)</span>}</legend>
            <TeamSelect team={team} value={f.team} disabled={!canAdd} onChange={(ids) => set("team", ids)} />
          </fieldset>

          <fieldset>
            <legend>Notes</legend>
            <textarea rows={3} value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value)} placeholder="Anything the team should know" />
          </fieldset>
          {error && <p className="field-error" role="alert">{error}</p>}
        </div>
        <div className="ag-form-foot">
          {client && canAdd && <button type="button" className="ag-delete" onClick={remove} disabled={busy}>Remove client</button>}
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : client ? "Save changes" : "Add client"}</button>
        </div>
      </form>
    </div>
  );
}

type BadField = "name" | "contact_email" | "end_date";
const fieldOf = (msg: string): BadField | null =>
  /client's name/i.test(msg) ? "name" : /email/i.test(msg) ? "contact_email" : /end date/i.test(msg) ? "end_date" : null;

function Field({ label, children, error }: { label: string; children: React.ReactNode; error?: string }) {
  return <label className="ag-field"><span>{label}</span>{children}{error && <small className="field-error ag-field-error" role="alert">{error}</small>}</label>;
}

// Team assigned: a dropdown with a checkbox per person, so several people can be picked.
// The picked people show as tags in the box; each tag can be removed with its ×.
function TeamSelect({ team, value, onChange, disabled }: { team: TeamMember[]; value: string[]; onChange: (ids: string[]) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const byId = new Map(team.map((t) => [t.id, t]));
  const picked = value.map((id) => byId.get(id)).filter((t): t is TeamMember => !!t);
  const shown = team.filter((t) => !q.trim() || `${t.name} ${t.email}`.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc, true); };
  }, [open]);

  return (
    <div className="ag-ms" ref={box}>
      <div className={`ag-ms-box${open ? " is-open" : ""}${disabled ? " is-disabled" : ""}`}>
        {picked.length ? picked.map((t) => (
          <span key={t.id} className="ag-ms-tag">
            <span className="ag-avatar ag-avatar-sm">{initials(t.name)}</span>{t.name}
            {!disabled && <button type="button" aria-label={`Remove ${t.name}`} onClick={() => toggle(t.id)}>×</button>}
          </span>
        )) : <span className="ag-ms-empty">Nobody assigned yet</span>}
        <button type="button" className="ag-ms-toggle" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
          {picked.length ? "Change" : "Select team members"}
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </button>
      </div>
      {open && (
        <div className="ag-ms-menu" role="listbox" aria-multiselectable="true" aria-label="Team members">
          <input className="ag-ms-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search team…" aria-label="Search team" autoFocus />
          <ul>
            {shown.map((t) => (
              <li key={t.id}>
                <label className={value.includes(t.id) ? "is-on" : ""}>
                  <input type="checkbox" checked={value.includes(t.id)} onChange={() => toggle(t.id)} />
                  <span className="ag-avatar ag-avatar-sm">{initials(t.name)}</span>
                  <span className="ag-ms-name">{t.name}<small>{t.email}</small></span>
                </label>
              </li>
            ))}
            {!shown.length && <li className="ag-ms-none">No one matches.</li>}
          </ul>
          <div className="ag-ms-foot">
            <span>{value.length} selected</span>
            <button type="button" className="btn-secondary btn-small" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
