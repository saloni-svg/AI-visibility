"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { assigneesOf, clientsOf, TASK_FILE_MAX, TASK_FILE_MAX_MB, TASK_FILES_MAX, TASK_STATUS, type AgencyTask, type Department, type Departments, type TaskFile, type TaskHistory, type TaskInput, type TaskStatus, type TeamMember } from "@/lib/agency-shared";
import Icon from "./Icon";
import { addNoteToTask, attachTaskFiles, changeTaskStatus, deleteTask, detachTaskFile, loadTaskHistory, saveTask, taskFileLink, taskFileUploadUrl } from "../(dashboard)/agency/tasks/actions";

type ClientLite = { id: string; name: string; team: string[] };

// A steady colour per person, so the same person always has the same avatar colour.
const AVATAR = ["#4F5BD5", "#C2410C", "#0F766E", "#7C3AED", "#0369A1", "#B91C5C", "#4D7C0F", "#9A3412"];
const avatarColor = (id: string) => AVATAR[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % AVATAR.length];
const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const fmtDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
// "4 Dec, 11:40 am" in the viewer's own time zone.
const fmtWhen = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase()}`;
};
// A server call that fails outright (most often: RyzeIQ was updated while this page was open, so the
// page is out of date) comes back as a normal error message instead of breaking the page.
const STALE = "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and try again.";
async function safe<T>(call: () => Promise<T>): Promise<T | { error: string }> {
  try { return await call(); } catch { return { error: STALE }; }
}
// Uploads one file straight to storage (through a one-time link from the server).
async function uploadFile(file: File, taskId: string | null): Promise<TaskFile> {
  const r = await safe(() => taskFileUploadUrl(file.name, file.size, taskId));
  if ("error" in r) throw new Error(r.error);
  const body = new FormData();
  body.append("cacheControl", "3600");
  body.append("", file);
  const res = await fetch(r.url, { method: "PUT", body, headers: { "x-upsert": "false" } });
  if (!res.ok) throw new Error(`"${file.name}" didn't upload (${res.status}). Try again.`);
  return { path: r.path, name: file.name, size: file.size, type: file.type };
}
// Files a browser can show by itself; the rest (zip, Word, Excel…) download.
const canPreview = (f: TaskFile) => /^(image\/|video\/|audio\/|text\/plain|text\/csv|application\/pdf)/i.test(f.type) || /\.(pdf|png|jpe?g|gif|webp|svg|mp4|webm|mov|mp3|wav|txt|csv)$/i.test(f.name);
const fileSize = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
// Notes with web addresses made clickable.
function Linked({ text }: { text: string }) {
  return <>{text.split(/(https?:\/\/[^\s<>"]+)/g).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a> : part))}</>;
}
// Waiting for an approval is with someone else, so it isn't late.
// Waiting for internal approval: the person who assigned the task approves it.
const approverOf = (t: AgencyTask) => (t.status === "internal_approval" ? t.created_by : null);
// A person's tasks: the ones assigned to them, plus the ones waiting for their approval.
const isFor = (t: AgencyTask, id: string) => assigneesOf(t).includes(id) || approverOf(t) === id;
// Month view: by due date, or the day it was added when there's no due date.
const monthOf = (t: AgencyTask) => (t.due_date ?? t.created_at).slice(0, 7);
const monthLabel = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const isLate = (t: AgencyTask) => !!t.due_date && t.status !== "done" && t.status !== "internal_approval" && t.status !== "client_approval" && t.due_date < todayIso();

// Dates and times are shown in the viewer's time zone, so they're written after the page loads.
function useMounted() {
  const [m, setM] = useState(false);
  useEffect(() => setM(true), []);
  return m;
}

export default function TeamTasks({ tasks, clients, team, meId, isManager, myDept, departments }: { tasks: AgencyTask[]; clients: ClientLite[]; team: TeamMember[]; meId: string; isManager: boolean; myDept: Department | null; departments: Departments }) {
  const DEPARTMENTS = departments;
  const router = useRouter();
  const mounted = useMounted();
  const [mineOnly, setMineOnly] = useState(false);
  const [member, setMember] = useState("all");
  const [status, setStatus] = useState<TaskStatus | "all">("all");
  const [dept, setDept] = useState<Department | "all">("all");
  const [client, setClient] = useState("all");
  const [month, setMonth] = useState("all");
  // The task form: a new task, an existing one to edit, or a copy of one (Duplicate).
  const [editing, setEditing] = useState<{ task: AgencyTask | null; copy?: boolean } | null>(null);
  const [viewing, setViewing] = useState<AgencyTask | null>(null);
  const [statusFor, setStatusFor] = useState<AgencyTask | null>(null);
  const byId = useMemo(() => new Map(team.map((t) => [t.id, t])), [team]);
  const clientName = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients]);
  const namesOf = (t: AgencyTask) => clientsOf(t).map((id) => clientName.get(id)).filter(Boolean).join(", ");
  const canEdit = () => isManager; // owners, admins and account managers add, edit and remove tasks
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [, startRemove] = useTransition();

  // People cards: everyone who has tasks or is on a client's team (only those with tasks in the
  // chosen department when one is picked).
  // The server only sends the tasks this person may see. "My tasks": the ones assigned to me.
  const visible = mineOnly ? tasks.filter((t) => isFor(t, meId)) : tasks;
  const months = [...new Set(tasks.map(monthOf))].sort().reverse();
  const inDept = visible.filter((t) => (!isManager || dept === "all" || t.department === dept) && (month === "all" || monthOf(t) === month));
  // Owners and admins see everyone; users see the people in their department (and themselves).
  const people = team
    .filter((p) => isManager || p.id === meId || (!!myDept && p.department === myDept))
    .filter((p) => !mineOnly || p.id === meId)
    .map((p) => {
      const mine = inDept.filter((t) => assigneesOf(t).includes(p.id));
      // Clients: the ones they're on the team for (Agency dashboard) plus the ones in their tasks.
      const handles = [...new Set([
        ...clients.filter((c) => c.team.includes(p.id)).map((c) => c.name),
        ...tasks.filter((t) => assigneesOf(t).includes(p.id)).flatMap((t) => clientsOf(t).map((id) => clientName.get(id))).filter((n): n is string => !!n),
      ])].sort((a, b) => a.localeCompare(b));
      const approve = inDept.filter((t) => approverOf(t) === p.id).length;
      return { ...p, open: mine.filter((t) => t.status !== "done").length, late: mine.filter(isLate).length, done: mine.filter((t) => t.status === "done").length, approve, total: mine.length + approve, handles };
    })
    .filter((p) => (isManager && dept !== "all" ? p.total || p.department === dept : p.total || p.handles.length || p.department))
    .sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));

  const shown = inDept.filter((t) =>
    (member === "all" || isFor(t, member)) && (status === "all" || t.status === status) && (client === "all" || clientsOf(t).includes(client)))
    // Done tasks go to the bottom; otherwise keep the order they came in (by due date).
    .sort((a, b) => Number(a.status === "done") - Number(b.status === "done"));
  const count = (s: TaskStatus) => inDept.filter((t) => (member === "all" || isFor(t, member)) && (client === "all" || clientsOf(t).includes(client)) && t.status === s).length;

  function removeTask(t: AgencyTask) {
    if (!confirm(`Remove the task "${t.title}"? This can't be undone.`)) return;
    setNotice(null);
    startRemove(async () => {
      const r = await safe(() => deleteTask(t.id, t.title));
      setNotice("error" in r ? { ok: false, text: r.error } : { ok: true, text: `Removed "${t.title}".` });
      router.refresh();
    });
  }

  return (
    <>
      <div className="tt-top">
        <div className="seg tt-view" role="group" aria-label="Which tasks">
          <button type="button" aria-pressed={!mineOnly} onClick={() => setMineOnly(false)}>{isManager ? "All tasks" : myDept ? `${DEPARTMENTS[myDept]} team` : "All my tasks"}</button>
          <button type="button" aria-pressed={mineOnly} onClick={() => { setMineOnly(true); setMember("all"); }}>View my tasks</button>
        </div>
        {isManager && <button type="button" className="btn-primary" onClick={() => { setNotice(null); setEditing({ task: null }); }}>+ Add task</button>}
      </div>
      {notice && <p className={`tt-notice${notice.ok ? "" : " is-warn"}`} role="status">{notice.text}<button type="button" onClick={() => setNotice(null)} aria-label="Close">✕</button></p>}

      {people.length > 0 && !mineOnly && (
        <section className="tt-people-wrap" aria-label="Team">
          <p className="tt-section-label">Team{people.length > 1 ? " · click a person to see only their tasks" : ""}</p>
          <div className="tt-people">
            {people.map((p) => (
              <button key={p.id} type="button" className={`tt-person${member === p.id ? " is-on" : ""}`} aria-pressed={member === p.id}
                onClick={() => setMember(member === p.id ? "all" : p.id)}>
                <span className="tt-person-head">
                  <span className="ag-avatar" style={{ background: avatarColor(p.id) }}>{initials(p.name)}</span>
                  <span className="tt-person-name"><b>{p.name}</b><small>{p.department ? DEPARTMENTS[p.department] : "No department"}</small></span>
                </span>
                <span className="tt-stats">
                  <span><b>{p.open}</b>Open</span>
                  <span className={`tt-stat-late${p.late ? " is-late" : ""}`}><b>{p.late}</b>Late</span>
                  <span className="tt-stat-done"><b>{p.done}</b>Done</span>
                </span>
                {p.approve > 0 && <span className="tt-approve-chip">{p.approve} waiting for {p.id === meId ? "your" : "their"} approval</span>}
                <span className="tt-person-clients" title={p.handles.join(", ")}>
                  {p.handles.length ? <>{p.handles.slice(0, 2).join(", ")}{p.handles.length > 2 && <span className="muted"> +{p.handles.length - 2} more</span>}</> : <span className="muted">No clients yet</span>}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="card ag-list">
        <div className="tt-filters">
          <h2 className="tt-list-title">{mineOnly ? "My tasks" : member !== "all" ? `${byId.get(member)?.name ?? "One person"}'s tasks` : "Tasks"} <span className="muted">({shown.length})</span></h2>
          {member !== "all" && (
            <button type="button" className="tt-clear" onClick={() => setMember("all")}>Show everyone ✕</button>
          )}
          <label>Status
            <select value={status} onChange={(e) => setStatus(e.target.value as TaskStatus | "all")}>
              <option value="all">All statuses</option>
              {(Object.keys(TASK_STATUS) as TaskStatus[]).map((s) => <option key={s} value={s}>{TASK_STATUS[s]} ({count(s)})</option>)}
            </select>
          </label>
          {isManager && <label>Department
            <select value={dept} onChange={(e) => setDept(e.target.value as Department | "all")}>
              <option value="all">All departments</option>
              {(Object.keys(DEPARTMENTS) as Department[]).map((d) => <option key={d} value={d}>{DEPARTMENTS[d]}</option>)}
            </select>
          </label>}
          <label>Month
            <select value={month} onChange={(e) => setMonth(e.target.value)}>
              <option value="all">All months</option>
              {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </label>
          <label>Client
            <select value={client} onChange={(e) => setClient(e.target.value)}>
              <option value="all">All clients</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        </div>

        {shown.length === 0 ? (
          <div className="ag-empty">
            <h3>{visible.length ? "No tasks match these filters" : mineOnly ? "You have no tasks yet" : "No tasks yet"}</h3>
            <p className="note">{visible.length ? "Try another person, month, status, department or client." : "Add a task to start tracking the work."}</p>
          </div>
        ) : (
          <div className="ag-table-wrap">
            <table className="ag-table tt-table">
              <thead><tr><th>Task</th><th>Client</th><th>Assigned to</th><th>Department</th><th>Due date</th><th>Status</th>{isManager && <th className="ag-actions">Actions</th>}</tr></thead>
              <tbody>
                {shown.map((t) => {
                  const late = isLate(t);
                  return (
                    <tr key={t.id} className={t.status === "need_changes" ? "tt-row-changes" : undefined}>
                      <td>
                        <button type="button" className="tt-title" onClick={() => setViewing(t)} title="Open the full task">{t.title}</button>
                        {!!t.attachments?.length && <span className="tt-clip" title={t.attachments.map((f) => f.name).join(", ")}>📎 {t.attachments.length}</span>}
                        {t.notes && <span className="ag-sub muted">{t.notes.length > 120 ? `${t.notes.slice(0, 120)}…` : t.notes}</span>}
                      </td>
                      <td>{namesOf(t) || <span className="muted">–</span>}</td>
                      <td><People ids={assigneesOf(t)} byId={byId} /></td>
                      <td>{t.department ? DEPARTMENTS[t.department] : <span className="muted">–</span>}</td>
                      <td className={late ? "tt-due-late" : ""}>{t.due_date ? `${fmtDay(t.due_date)}${late ? " · late" : ""}` : <span className="muted">–</span>}</td>
                      <td>
                        <button type="button" className={`tt-status tt-s-${t.status}`} onClick={() => setStatusFor(t)}
                          title={t.status === "need_changes" && t.change_note ? `Changes needed: ${t.change_note}\n(click to see the full note and history)` : "Change status"}>{TASK_STATUS[t.status]} ▾</button>
                        {approverOf(t) && <small className="tt-approver">{approverOf(t) === meId ? "Needs your approval" : `Approval: ${byId.get(approverOf(t)!)?.name ?? "whoever assigned it"}`}</small>}
                        <small className="tt-since">{mounted ? `Since ${fmtWhen(t.status_at)}` : " "}</small>
                      </td>
                      {isManager && (
                        <td className="ag-actions">
                          <span className="tt-row-actions">
                            <button type="button" className="btn-secondary btn-small" onClick={() => { setNotice(null); setEditing({ task: t }); }}>Edit</button>
                            <button type="button" className="btn-secondary btn-small" onClick={() => { setNotice(null); setEditing({ task: t, copy: true }); }}>Duplicate</button>
                            <button type="button" className="btn-secondary btn-small tt-remove" onClick={() => removeTask(t)}>Remove</button>
                          </span>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {viewing && (
        <TaskView departments={departments} task={viewing} clientName={namesOf(viewing) || null} byId={byId} isManager={canEdit()} meId={meId} mounted={mounted}
          onFilesChanged={() => router.refresh()}
          onClose={() => setViewing(null)}
          onEdit={() => { setViewing(null); setNotice(null); setEditing({ task: viewing }); }}
          onDuplicate={() => { setViewing(null); setNotice(null); setEditing({ task: viewing, copy: true }); }}
          onStatus={() => { setViewing(null); setStatusFor(viewing); }} />
      )}
      {editing && (
        <TaskForm key={`${editing.task?.id ?? "new"}${editing.copy ? "-copy" : ""}`} task={editing.copy ? null : editing.task} from={editing.task} clients={clients} team={team} departments={departments} canRemove={!!editing.task && !editing.copy && isManager}
          onClose={() => setEditing(null)} onSaved={(msg) => { setEditing(null); setNotice(msg ?? null); router.refresh(); }} />
      )}
      {statusFor && (
        <StatusForm task={statusFor} clientName={namesOf(statusFor) || null} byId={byId}
          onClose={() => setStatusFor(null)} onSaved={(msg) => { setStatusFor(null); setNotice(msg ?? null); router.refresh(); }} />
      )}
    </>
  );
}

// Everyone a task is assigned to, each with their avatar.
function People({ ids, byId }: { ids: string[]; byId: Map<string, TeamMember> }) {
  const list = ids.map((id) => byId.get(id)).filter((p): p is TeamMember => !!p);
  if (!list.length) return <span className="muted">Not assigned</span>;
  return (
    <span className="tt-people-list">
      {list.map((p) => <span key={p.id} className="tt-who"><span className="ag-avatar ag-avatar-sm" style={{ background: avatarColor(p.id) }}>{initials(p.name)}</span>{p.name}</span>)}
    </span>
  );
}

// "Assign to": pick one or more people.
function AssignPicker({ team, departments: DEPARTMENTS, value, onChange }: { team: TeamMember[]; departments: Departments; value: string[]; onChange: (ids: string[]) => void }) {
  return <MultiPicker items={team.map((t) => ({ id: t.id, name: t.name, sub: t.department ? DEPARTMENTS[t.department] : undefined }))} avatars
    value={value} onChange={onChange} empty="Not assigned" placeholder="Type a name…" noMatch="No one matches" clear="Clear (not assigned)" />;
}

// "Client": pick one or more clients (none = internal).
function ClientPicker({ clients, value, onChange }: { clients: ClientLite[]; value: string[]; onChange: (ids: string[]) => void }) {
  return <MultiPicker items={clients.map((c) => ({ id: c.id, name: c.name }))}
    value={value} onChange={onChange} empty="No client (internal)" placeholder="Type a client…" noMatch="No client matches" clear="Clear (no client)" />;
}

// Pick one or more from a list. The chosen ones show as chips; the list opens below.
type PickItem = { id: string; name: string; sub?: string };
function MultiPicker({ items, value, onChange, avatars, empty, placeholder, noMatch, clear }: {
  items: PickItem[]; value: string[]; onChange: (ids: string[]) => void; avatars?: boolean; empty: string; placeholder: string; noMatch: string; clear: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) search.current?.focus(); else setQ(""); }, [open]);
  // Typing finds names: names starting with what's typed come first, then names containing it.
  const needle = q.trim().toLowerCase();
  const found = !needle ? items : [
    ...items.filter((t) => t.name.toLowerCase().startsWith(needle)),
    ...items.filter((t) => !t.name.toLowerCase().startsWith(needle) && t.name.toLowerCase().includes(needle)),
  ];
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("mousedown", out);
    window.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", out); window.removeEventListener("keydown", esc, true); };
  }, [open]);
  const byId = new Map(items.map((t) => [t.id, t]));
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const avatar = (t: PickItem) => avatars ? <span className="ag-avatar ag-avatar-sm" style={{ background: avatarColor(t.id) }}>{initials(t.name)}</span> : null;
  return (
    <div className="tt-assign" ref={ref}>
      <button type="button" className="tt-assign-btn" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey) { e.preventDefault(); setOpen(true); setQ(e.key); } }}>
        {value.length ? (
          <span className="tt-assign-chips">
            {value.map((id) => byId.get(id)).filter((p): p is PickItem => !!p).map((p) => (
              <span key={p.id} className="tt-chip">
                {avatar(p)}{p.name}
                <span role="button" tabIndex={-1} className="tt-chip-x" aria-label={`Remove ${p.name}`} onClick={(e) => { e.stopPropagation(); toggle(p.id); }}>✕</span>
              </span>
            ))}
          </span>
        ) : <span className="muted">{empty}</span>}
        <span className="tt-assign-caret" aria-hidden>▾</span>
      </button>
      {open && (
        <ul className="tt-assign-list" role="listbox" aria-multiselectable="true">
          <li className="tt-assign-search">
            <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (found[0]) { toggle(found[0].id); setQ(""); } } }} />
          </li>
          {found.length === 0 && <li className="tt-assign-none muted">{noMatch} "{q}"</li>}
          {found.map((t) => (
            <li key={t.id}>
              <label className={value.includes(t.id) ? "is-on" : ""}>
                <input type="checkbox" checked={value.includes(t.id)} onChange={() => toggle(t.id)} />
                {avatar(t)}
                <span>{t.name}{t.sub ? <span className="muted"> ({t.sub})</span> : null}</span>
              </label>
            </li>
          ))}
          {value.length > 0 && <li className="tt-assign-clear"><button type="button" onClick={() => onChange([])}>{clear}</button></li>}
        </ul>
      )}
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="ag-modal" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {children}
    </div>
  );
}

// "task": the task being edited (null for a new one). "from": the task the form starts from, the same
// task when editing, or the one being duplicated (its details and files, saved as a new To do task).
function TaskForm({ task, from, clients, team, departments: DEPARTMENTS, canRemove, onClose, onSaved }: { task: AgencyTask | null; from: AgencyTask | null; clients: ClientLite[]; team: TeamMember[]; departments: Departments; canRemove: boolean; onClose: () => void; onSaved: (msg?: { ok: boolean; text: string }) => void }) {
  const copy = !task && !!from;
  const [f, setF] = useState<TaskInput>({
    title: from?.title ?? "", client_id: from?.client_id ?? null, client_ids: from ? clientsOf(from) : [], assignee: from?.assignee ?? null, assignees: from ? assigneesOf(from) : [],
    department: from?.department ?? null, due_date: from?.due_date ?? null, notes: from?.notes ?? null,
    attachments: from?.attachments ?? [],
    known: task ? (task.attachments ?? []).map((x) => x.path) : [],
  });
  const [uploading, setUploading] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const set = <K extends keyof TaskInput>(k: K, v: TaskInput[K]) => setF((x) => ({ ...x, [k]: v }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    start(async () => {
      const r = await safe(() => saveTask(task?.id ?? null, f));
      if ("error" in r) return setError(r.error);
      const e = r.email;
      onSaved(!e ? { ok: true, text: task ? "Task saved." : "Task added." }
        : e.sent ? { ok: true, text: `${task ? "Task saved" : "Task added"}. Email sent to ${e.to}.` }
        : { ok: false, text: `${task ? "Task saved" : "Task added"}, but the email to ${e.to} wasn't sent: ${e.error ?? "unknown error"}` });
    });
  }
  async function addFiles(list: FileList | null) {
    const files = [...(list ?? [])];
    if (!files.length) return;
    setError("");
    if (f.attachments.length + files.length > TASK_FILES_MAX) return setError(`A task can have up to ${TASK_FILES_MAX} files.`);
    const big = files.find((x) => x.size > TASK_FILE_MAX);
    if (big) return setError(`"${big.name}" is bigger than ${TASK_FILE_MAX_MB} MB, the most a file can be.`);
    for (const file of files) {
      setUploading(file.name);
      try {
        const added = await uploadFile(file, task?.id ?? null);
        setF((x) => ({ ...x, attachments: [...x.attachments, added] }));
      } catch (e) {
        setError((e as Error).message);
        break;
      }
    }
    setUploading("");
  }
  function remove() {
    if (!task || !confirm(`Remove the task "${task.title}"?`)) return;
    start(async () => {
      const r = await safe(() => deleteTask(task.id, task.title));
      if ("error" in r) setError(r.error); else onSaved();
    });
  }

  return (
    <Modal title={task ? "Edit task" : copy ? "Duplicate task" : "Add a task"} onClose={onClose}>
      <form className="ag-form tt-form" onSubmit={submit} noValidate>
        <div className="ag-form-head">
          <h2>{task ? "Edit task" : copy ? "Duplicate task" : "Add a task"}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="ag-form-body">
          <label className="ag-field">What needs to be done?
            <input value={f.title} onChange={(e) => set("title", e.target.value)} autoFocus maxLength={200} />
          </label>
          <div className="ag-field">Client
            <ClientPicker clients={clients} value={f.client_ids} onChange={(ids) => setF((x) => ({ ...x, client_ids: ids, client_id: ids[0] ?? null }))} />
          </div>
          <div className="ag-grid">
            <div className="ag-field">Assign to
              <AssignPicker team={team} departments={DEPARTMENTS} value={f.assignees} onChange={(ids) => {
                const d = ids.length ? team.find((t) => t.id === ids[0])?.department : null;
                setF((x) => ({ ...x, assignees: ids, assignee: ids[0] ?? null, department: x.department ?? d ?? null }));
              }} />
            </div>
            <label className="ag-field">Department
              <select value={f.department ?? ""} onChange={(e) => set("department", (e.target.value || null) as Department | null)}>
                <option value="">Choose…</option>
                {(Object.keys(DEPARTMENTS) as Department[]).map((d) => <option key={d} value={d}>{DEPARTMENTS[d]}</option>)}
              </select>
            </label>
          </div>
          <label className="ag-field">Due date
            <input type="date" value={f.due_date ?? ""} onChange={(e) => set("due_date", e.target.value || null)} />
          </label>
          <label className="ag-field">Notes <span className="muted">(optional)</span>
            <textarea rows={3} value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value || null)} maxLength={2000} />
          </label>
          <div className="ag-field">
            <span>Files <span className="muted">(optional, up to {TASK_FILES_MAX}, {TASK_FILE_MAX_MB} MB each)</span></span>
            {f.attachments.length > 0 && (
              <ul className="tt-files">
                {f.attachments.map((x) => (
                  <li key={x.path}>
                    <span className="tt-file-name">📎 {x.name}</span><span className="muted">{fileSize(x.size)}</span>
                    <button type="button" className="tt-file-x" onClick={() => setF((y) => ({ ...y, attachments: y.attachments.filter((z) => z.path !== x.path) }))} aria-label={`Remove ${x.name}`}>✕</button>
                  </li>
                ))}
              </ul>
            )}
            <label className={`tt-attach${uploading ? " is-busy" : ""}`}>
              <input type="file" multiple disabled={!!uploading || busy} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
              {uploading ? `Uploading ${uploading}…` : "+ Attach files"}
            </label>
          </div>
          {copy && <p className="tt-auto">This makes a new task with the same details and files. It starts as To do; change anything you need first.</p>}
          {error && <p className="field-error" role="alert">{error}</p>}
        </div>
        <div className="ag-form-foot">
          {canRemove && <button type="button" className="ag-delete" onClick={remove} disabled={busy}>Remove task</button>}
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy || !!uploading}>{busy ? "Saving…" : task ? "Save changes" : copy ? "Save copy" : "Save task"}</button>
        </div>
      </form>
    </Modal>
  );
}

function StatusForm({ task, clientName, byId, onClose, onSaved }: { task: AgencyTask; clientName: string | null; byId: Map<string, TeamMember>; onClose: () => void; onSaved: (msg?: { ok: boolean; text: string }) => void }) {
  const [picked, setPicked] = useState<TaskStatus>(task.status);
  const [note, setNote] = useState(task.status === "need_changes" ? task.change_note ?? "" : "");
  const [history, setHistory] = useState<TaskHistory[] | null>(null);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const who = assigneesOf(task).map((id) => byId.get(id)?.name).filter(Boolean).join(", ") || null;

  useEffect(() => {
    safe(() => loadTaskHistory(task.id)).then((r) => setHistory("error" in r ? [] : r.history));
  }, [task.id]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (picked === "need_changes" && !note.trim()) { setError("Write what changes are needed."); return; }
    start(async () => {
      const r = await safe(() => changeTaskStatus(task.id, picked, picked === "need_changes" ? note : null));
      if ("error" in r) { setError(r.error); return; }
      const e = r.email;
      onSaved(!e ? undefined : e.sent ? { ok: true, text: `Status changed. ${e.name} (who assigned the task) was emailed at ${e.to}.` }
        : { ok: false, text: `Status changed, but the email to ${e.to} wasn't sent: ${e.error ?? "unknown error"}` });
    });
  }

  return (
    <Modal title="Change status" onClose={onClose}>
      <form className="ag-form tt-form" onSubmit={submit} noValidate>
        <div className="ag-form-head">
          <div>
            <p className="tt-form-sub">{[clientName, who].filter(Boolean).join(" · ") || "Team task"}</p>
            <h2>{task.title}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="ag-form-body">
          <fieldset>
            <legend>Change status to</legend>
            <div className="tt-options">
              {(Object.keys(TASK_STATUS) as TaskStatus[]).map((s) => (
                <label key={s} className={`tt-option${picked === s ? " is-on" : ""}`}>
                  <input type="radio" name="status" value={s} checked={picked === s} onChange={() => setPicked(s)} />
                  <span className={`tt-status tt-s-${s}`}>{TASK_STATUS[s]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {picked === "need_changes" && (
            <label className="ag-field">What changes are needed? <span className="muted">(required)</span>
              <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} autoFocus />
            </label>
          )}
          <p className="tt-auto">The date and time are saved automatically when you click Save.</p>
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="tt-history">
            <b>Status history</b>
            {history === null ? <p className="note">Loading…</p> : history.length === 0 ? <p className="note">No changes yet.</p> : (
              <ul>
                {history.map((h) => (
                  <li key={h.id}>
                    <span>{TASK_STATUS[h.status] ?? h.status} <span className="muted">· {(h.changed_by && byId.get(h.changed_by)?.name) || "someone"}</span>
                      {h.note && <span className="tt-history-note">{h.note}</span>}
                    </span>
                    <span className="muted tt-history-when">{fmtWhen(h.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <div className="ag-form-foot">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}

// The whole task, for everyone who can see it. Only owners and admins get Edit and Duplicate;
// everyone can download its files and change its status.
function TaskView({ departments: DEPARTMENTS, task, clientName, byId, isManager, meId, mounted, onFilesChanged, onClose, onEdit, onDuplicate, onStatus }: {
  departments: Departments; task: AgencyTask; clientName: string | null; byId: Map<string, TeamMember>; isManager: boolean; meId: string; mounted: boolean;
  onFilesChanged: () => void; onClose: () => void; onEdit: () => void; onDuplicate: () => void; onStatus: () => void;
}) {
  const [files, setFiles] = useState<TaskFile[]>(task.attachments ?? []);
  const [uploading, setUploading] = useState("");
  const [notes, setNotes] = useState(task.notes ?? "");
  const [noting, setNoting] = useState<string | null>(null); // the note being written; null = closed
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteError, setNoteError] = useState("");
  async function saveNote() {
    if (!noting?.trim()) return setNoteError("Write the note first.");
    setNoteBusy(true); setNoteError("");
    const r = await safe(() => addNoteToTask(task.id, noting));
    setNoteBusy(false);
    if ("error" in r) return setNoteError(r.error);
    setNotes(r.notes); setNoting(null); onFilesChanged();
  }
  async function attach(list: FileList | null) {
    const picked = [...(list ?? [])];
    if (!picked.length) return;
    setError("");
    if (files.length + picked.length > TASK_FILES_MAX) return setError(`A task can have up to ${TASK_FILES_MAX} files.`);
    const big = picked.find((x) => x.size > TASK_FILE_MAX);
    if (big) return setError(`"${big.name}" is bigger than ${TASK_FILE_MAX_MB} MB, the most a file can be.`);
    const done: TaskFile[] = [];
    for (const file of picked) {
      setUploading(file.name);
      try { done.push(await uploadFile(file, task.id)); } catch (e) { setError((e as Error).message); break; }
    }
    if (done.length) {
      const r = await safe(() => attachTaskFiles(task.id, done));
      if ("error" in r) setError(r.error); else { setFiles(r.files); onFilesChanged(); }
    }
    setUploading("");
  }
  async function detach(f: TaskFile) {
    if (!confirm(`Remove the file "${f.name}" from this task?`)) return;
    setError(""); setOpening(f.path);
    const r = await safe(() => detachTaskFile(task.id, f.path, f.name));
    setOpening("");
    if ("error" in r) setError(r.error); else { setFiles(r.files); onFilesChanged(); }
  }
  const [history, setHistory] = useState<TaskHistory[] | null>(null);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState("");
  const by = task.created_by ? byId.get(task.created_by)?.name : null;
  const late = isLate(task);
  useEffect(() => {
    safe(() => loadTaskHistory(task.id)).then((r) => setHistory("error" in r ? [] : r.history));
  }, [task.id]);
  // Open: in a new tab (the tab is opened straight away so the browser doesn't block it, then
  // pointed at the file). Download: saves it.
  async function open(f: TaskFile, download = false) {
    setError(""); setOpening(f.path);
    const tab = download ? null : window.open("", "_blank");
    const r = await safe(() => taskFileLink(task.id, f.path, download || !canPreview(f)));
    setOpening("");
    if ("error" in r) { tab?.close(); setError(r.error); return; }
    if (tab && canPreview(f)) tab.location.href = r.url;
    else { tab?.close(); window.location.href = r.url; }
  }
  const rows: [string, React.ReactNode][] = [
    ["Client", clientName ?? <span className="muted">No client (internal)</span>],
    ["Assigned to", <People key="p" ids={assigneesOf(task)} byId={byId} />],
    ["Department", task.department ? DEPARTMENTS[task.department] : <span className="muted">–</span>],
    ["Due date", task.due_date ? <span className={late ? "tt-due-late" : ""}>{new Date(`${task.due_date}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", year: "numeric" })}{late ? " · late" : ""}</span> : <span className="muted">No due date</span>],
    ["Status", <span key="s"><span className={`tt-status tt-s-${task.status}`}>{TASK_STATUS[task.status]}</span> <small className="muted">{mounted ? `since ${fmtWhen(task.status_at)}` : ""}</small></span>],
    ["Added", <span key="a">{mounted ? fmtWhen(task.created_at) : ""}{by ? ` by ${by}` : ""}</span>],
  ];
  return (
    <Modal title={task.title} onClose={onClose}>
      <div className="ag-form tt-form tt-view-task">
        <div className="ag-form-head">
          <div>
            <p className="tt-form-sub">Task</p>
            <h2>{task.title}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="ag-form-body">
          <dl className="tt-facts">
            {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          {task.status === "need_changes" && task.change_note && (
            <div className="tt-changes-box"><b>Changes needed</b><p><Linked text={task.change_note} /></p></div>
          )}
          <div className="tt-view-block">
            <b>Notes</b>
            {notes ? <p className="tt-view-notes"><Linked text={notes} /></p> : <p className="note">No notes.</p>}
            {noting === null ? (
              <button type="button" className="tt-attach tt-add-note" onClick={() => { setNoting(""); setNoteError(""); }}>+ Add note</button>
            ) : (
              <div className="tt-note-box">
                <textarea rows={3} value={noting} autoFocus maxLength={4000} onChange={(e) => setNoting(e.target.value)} placeholder="Write a note for this task…" aria-label="New note" />
                <div className="tt-note-actions">
                  <button type="button" className="btn-secondary btn-small" onClick={() => { setNoting(null); setNoteError(""); }} disabled={noteBusy}>Cancel</button>
                  <button type="button" className="btn-primary btn-small" onClick={saveNote} disabled={noteBusy}>{noteBusy ? "Saving…" : "Save note"}</button>
                </div>
              </div>
            )}
            {noteError && <p className="field-error" role="alert">{noteError}</p>}
          </div>
          <div className="tt-view-block">
            <b>Files</b>
            {files.length ? (
              <ul className="tt-files">
                {files.map((f) => (
                  <li key={f.path}>
                    <button type="button" className="tt-file-open" onClick={() => open(f)} disabled={opening === f.path} title={canPreview(f) ? "Open in a new tab" : "Download"}>📎 {f.name}</button>
                    <span className="muted tt-file-meta">{opening === f.path ? "One moment…" : `${fileSize(f.size)}${f.by ? ` · ${f.by === meId ? "you" : byId.get(f.by)?.name ?? "someone"}` : ""}${f.at && mounted ? ` · ${fmtWhen(f.at)}` : ""}`}</span>
                    {canPreview(f) && <button type="button" className="tt-file-dl" onClick={() => open(f, true)} disabled={opening === f.path}>Download</button>}
                    {(isManager || f.by === meId) && <button type="button" className="tt-file-x" onClick={() => detach(f)} disabled={opening === f.path} aria-label={`Remove ${f.name}`} title="Remove file">✕</button>}
                  </li>
                ))}
              </ul>
            ) : <p className="note">No files yet.</p>}
            <label className={`tt-attach${uploading ? " is-busy" : ""}`}>
              <input type="file" multiple disabled={!!uploading} onChange={(e) => { attach(e.target.files); e.target.value = ""; }} />
              {uploading ? `Uploading ${uploading}…` : "+ Attach files"}
            </label>
            {error && <p className="field-error" role="alert">{error}</p>}
          </div>
          <div className="tt-history">
            <b>Status history</b>
            {history === null ? <p className="note">Loading…</p> : history.length === 0 ? <p className="note">No changes yet.</p> : (
              <ul>
                {history.map((h) => (
                  <li key={h.id}>
                    <span>{TASK_STATUS[h.status] ?? h.status} <span className="muted">· {(h.changed_by && byId.get(h.changed_by)?.name) || "someone"}</span>
                      {h.note && <span className="tt-history-note">{h.note}</span>}
                    </span>
                    <span className="muted tt-history-when">{fmtWhen(h.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <div className="ag-form-foot">
          {isManager && <button type="button" className="btn-secondary" onClick={onDuplicate}>Duplicate</button>}
          {isManager && <button type="button" className="btn-secondary" onClick={onEdit}>Edit</button>}
          <button type="button" className="btn-secondary" onClick={onStatus}>Change status</button>
          <button type="button" className="btn-primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </Modal>
  );
}
