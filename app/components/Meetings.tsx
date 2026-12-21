"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import type { FathomMeeting, Invitee, Person, SharedMeeting, TranscriptLine } from "@/lib/fathom-shared";
import Icon from "./Icon";
import { deleteMeeting, disconnectMyFathom, loadMeeting, loadMeetings, shareMeeting, shareSavedMeeting } from "../(dashboard)/agency/meetings/actions";

type Flash = { ok: boolean; text: string } | null;
type Opened = { title: string; started: string | null; ended: string | null; url: string | null; ref: { recording_id: number; of: string } | { id: string }; by?: string };

const STALE = "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and try again.";
async function safe<T>(call: () => Promise<T>): Promise<T | { error: string }> {
  try { return await call(); } catch { return { error: STALE }; }
}

// "12 Dec 2026, 3:05 pm" in the viewer's own time zone.
const when = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase()}`;
};
const length = (a: string | null, b: string | null) => {
  if (!a || !b) return "";
  const m = Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000);
  return m > 0 ? (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`) : "";
};
const people = (list: Invitee[]) => {
  const names = list.map((i) => i.name).filter(Boolean);
  return names.length > 3 ? `${names.slice(0, 3).join(", ")} +${names.length - 3}` : names.join(", ");
};
const ROLE: Record<string, string> = { owner: "Owner", admin: "Admin", account_manager: "Account manager", user: "Team member" };

// Agency › Meetings (owner and account managers). Account managers: their own Fathom meetings.
// Owner: everyone's, with a "Taken by" filter.
export default function Meetings({ meId, connected, configured, owner, people: who, team, shared: sharedIn = [], flash }: { meId: string; connected: boolean; configured: boolean; owner: boolean; people: Person[]; team: Person[]; shared?: SharedMeeting[]; flash: Flash }) {
  const router = useRouter();
  // Account managers: "My meetings" (their own) and "All" (their own plus meetings shared with them).
  const [tab, setTab] = useState<"mine" | "all">("mine");
  const [shared, setShared] = useState<SharedMeeting[]>(sharedIn);
  const [msg, setMsg] = useState<Flash>(flash);
  const [open, setOpen] = useState<Opened | null>(null);
  const [by, setBy] = useState<string>(owner ? "all" : meId);
  const [meetings, setMeetings] = useState<FathomMeeting[]>([]);
  const [next, setNext] = useState<Record<string, string> | null>(null);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, start] = useTransition();

  // Drop ?fathom=… from the address so a reload doesn't show the message again.
  useEffect(() => { if (flash) router.replace("/agency/meetings", { scroll: false }); }, [flash, router]);

  const connectedIds = who.filter((p) => p.connected && (owner || p.id === meId)).map((p) => p.id);
  const ids = by === "all" ? connectedIds : connectedIds.filter((id) => id === by);
  const key = ids.join(",");
  const load = useCallback(async (list: string[], cursors: Record<string, string> | null) => {
    if (!list.length && !cursors) { setMeetings([]); setNext(null); return; }
    setLoading(true);
    setErrors([]);
    const r = await safe(() => loadMeetings(list, cursors));
    setLoading(false);
    if ("error" in r) return setErrors([r.error]);
    setMeetings((x) => (cursors ? [...x, ...r.meetings] : r.meetings));
    setNext(r.next);
    setErrors(r.errors);
  }, []);
  useEffect(() => { load(key ? key.split(",") : [], null); }, [key, load]);

  function disconnect() {
    if (!confirm("Disconnect Fathom? Meetings you already shared stay shared.")) return;
    start(async () => {
      const r = await safe(() => disconnectMyFathom());
      if ("error" in r) return setMsg({ ok: false, text: r.error });
      router.refresh();
    });
  }

  const notSetUp = !configured && !connected;
  const connectCard = (
    <section className="card empty-state mt-connect">
      <h2>Connect your Fathom account</h2>
      <p className="note">See your meeting recordings here and share any meeting with people on the team.</p>
      <a className="btn-primary" href="/fathom/connect">Connect Fathom</a>
    </section>
  );

  return (
    <>
      {msg && <p className={`mt-flash ${msg.ok ? "is-ok" : "is-error"}`} role="status">{msg.text} <button type="button" className="link-btn" onClick={() => setMsg(null)}>Dismiss</button></p>}
      {notSetUp ? (
        <section className="card empty-state">
          <h2>Fathom isn&apos;t set up yet</h2>
          <p className="note">Add FATHOM_CLIENT_ID and FATHOM_CLIENT_SECRET to the environment. Then a Connect Fathom button shows here.</p>
        </section>
      ) : (
        <>
          {!owner && (
            <div className="mt-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === "mine"} className={tab === "mine" ? "is-on" : ""} onClick={() => setTab("mine")}>My meetings</button>
              <button type="button" role="tab" aria-selected={tab === "all"} className={tab === "all" ? "is-on" : ""} onClick={() => setTab("all")}>All{shared.length ? <span className="mt-count" title="Shared with you">+{shared.length} shared</span> : null}</button>
            </div>
          )}
          {!owner && !connected && tab === "mine" ? connectCard : (
            <section className="card mt-list">
              <div className="mt-list-head">
                {owner ? (
                  <label className="mt-filter">Taken by
                    <select value={by} onChange={(e) => setBy(e.target.value)}>
                      <option value="all">Everyone</option>
                      {([["owner", "Owner"], ["account_manager", "Account managers"]] as const).map(([role, label]) => {
                        const list = who.filter((p) => p.role === role);
                        return list.length ? (
                          <optgroup key={role} label={label}>
                            {list.map((p) => <option key={p.id} value={p.id} disabled={!p.connected}>{p.name}{p.id === meId ? " (you)" : ""}{p.connected ? "" : " (Fathom not connected)"}</option>)}
                          </optgroup>
                        ) : null;
                      })}
                    </select>
                  </label>
                ) : connected ? <span className="mt-status"><Icon name="check" size={14} /> Connected to Fathom</span>
                  : <span className="note">Connect Fathom to see your own meetings here too.</span>}
                <span>
                  {(owner || connected) && <button type="button" className="link-btn" onClick={() => { load(ids, null); router.refresh(); }} disabled={loading}>Refresh</button>}
                  {connected
                    ? <button type="button" className="link-btn" onClick={disconnect} disabled={busy}>Disconnect my Fathom</button>
                    : <a className="link-btn mt-connect-link" href="/fathom/connect">Connect my Fathom</a>}
                </span>
              </div>
              {errors.map((e) => <p key={e} className="mt-error" role="alert">{e}</p>)}
              {(() => {
                const showShared = !owner && tab === "all";
                // Own meetings and shared ones together, newest first.
                const rows: ({ kind: "own"; at: string; m: FathomMeeting } | { kind: "shared"; at: string; m: SharedMeeting })[] = [
                  ...meetings.map((m) => ({ kind: "own" as const, at: m.started_at ?? "", m })),
                  ...(showShared ? shared.map((m) => ({ kind: "shared" as const, at: m.started_at ?? m.shared_at, m })) : []),
                ].sort((a, b) => b.at.localeCompare(a.at));
                if (!loading && !errors.length && !rows.length) {
                  return <p className="note mt-empty">{showShared ? "No meetings yet, and nothing has been shared with you." : ids.length ? "No meetings yet." : "No one has connected Fathom yet. Account managers connect it from their own Meetings page."}</p>;
                }
                return (
                  <ul className="mt-rows">
                    {rows.map((r) => r.kind === "own" ? (
                      <MeetingRow key={`${r.m.owner_id}-${r.m.recording_id}`} m={r.m} team={team} showOwner={owner}
                        onOpen={() => setOpen({ title: r.m.title, started: r.m.started_at, ended: r.m.ended_at, url: r.m.url, ref: { recording_id: r.m.recording_id, of: r.m.owner_id }, by: owner && r.m.owner_id !== meId ? r.m.owner_name : undefined })}
                        onShared={(ids2, text) => { const m = r.m; setMeetings((x) => x.map((y) => (y.owner_id === m.owner_id && y.recording_id === m.recording_id ? { ...y, shared_with: ids2 } : y))); setMsg({ ok: true, text }); }}
                        onError={(text) => setMsg({ ok: false, text })}
                        onDeleted={(text) => { const m = r.m; setMeetings((x) => x.filter((y) => !(y.owner_id === m.owner_id && y.recording_id === m.recording_id))); setMsg({ ok: true, text }); }} />
                    ) : (
                      <SharedRow key={r.m.id} m={r.m} team={team.filter((t) => t.id !== r.m.owner_id)}
                        onOpen={() => setOpen({ title: r.m.title, started: r.m.started_at, ended: r.m.ended_at, url: r.m.fathom_url, ref: { id: r.m.id }, by: r.m.shared_by })}
                        onShared={(ids2, text) => { const id = r.m.id; setShared((x) => x.map((y) => (y.id === id ? { ...y, shared_with: ids2 } : y))); setMsg({ ok: true, text }); }}
                        onError={(text) => setMsg({ ok: false, text })} />
                    ))}
                  </ul>
                );
              })()}
              {loading && <p className="note mt-empty">Loading meetings…</p>}
              {next && !loading && <button type="button" className="btn-secondary mt-more" onClick={() => load([], next)}>Load more</button>}
            </section>
          )}
        </>
      )}
      {open && <MeetingView meeting={open} onClose={() => setOpen(null)} />}
    </>
  );
}

// Agency › Meeting details: meetings shared with me.
export function MeetingDetails({ shared }: { shared: SharedMeeting[] }) {
  const [open, setOpen] = useState<Opened | null>(null);
  return (
    <>
      <SharedList shared={shared} onOpen={(m) => setOpen({ title: m.title, started: m.started_at, ended: m.ended_at, url: m.fathom_url, ref: { id: m.id }, by: m.shared_by })} />
      {open && <MeetingView meeting={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function MeetingRow({ m, team, showOwner, onOpen, onShared, onError, onDeleted }: { m: FathomMeeting; team: Person[]; showOwner: boolean; onOpen: () => void; onShared: (ids: string[], text: string) => void; onError: (text: string) => void; onDeleted: (text: string) => void }) {
  const [deleting, startDelete] = useTransition();
  function remove() {
    if (!confirm(`Delete "${m.title}" from RyzeIQ?${m.shared_with.length ? " The people it's shared with will lose it too." : ""} The recording stays in Fathom.`)) return;
    startDelete(async () => {
      const r = await safe(() => deleteMeeting(m.owner_id, m.recording_id, m.title));
      if ("error" in r) return onError(r.error);
      onDeleted(`Deleted "${m.title}".`);
    });
  }
  const names = new Map(team.map((a) => [a.id, a.name]));
  const sharedNames = m.shared_with.map((id) => names.get(id)).filter(Boolean) as string[];
  return (
    <li className="mt-row">
      <div className="mt-main">
        <button type="button" className="mt-title" onClick={onOpen}>{m.title}</button>
        <span className="mt-meta">{[showOwner ? `Taken by ${m.owner_name}` : "", when(m.started_at), length(m.started_at, m.ended_at)].filter(Boolean).join(" · ")}</span>
        {m.invitees.length > 0 && <span className="mt-meta">{people(m.invitees)}</span>}
      </div>
      <div className="mt-actions">
        {sharedNames.length > 0 && <span className="mt-chip" title={`Shared with ${sharedNames.join(", ")}`}>Shared with {sharedNames.join(", ")}</span>}
        <button type="button" className="btn-secondary" onClick={onOpen}>View</button>
        <SharePicker m={m} team={team.filter((t) => t.id !== m.owner_id)} onShared={onShared} onError={onError}
          saveTo={(ids) => { const { shared_with: _s, owner_id, owner_name: _n, ...meeting } = m; return shareMeeting(owner_id, meeting, ids); }} />
        <button type="button" className="btn-secondary mt-delete" onClick={remove} disabled={deleting}>{deleting ? "Deleting…" : "Delete"}</button>
      </div>
    </li>
  );
}

// "Share" dropdown: tick team members, then Share. Unticking everyone stops sharing.
function SharePicker({ m, team, onShared, onError, saveTo, locked = [] }: { m: Pick<FathomMeeting, "title" | "shared_with">; team: Person[]; onShared: (ids: string[], text: string) => void; onError: (text: string) => void; saveTo: (ids: string[]) => Promise<{ ok: true; shared_with: string[] } | { error: string }>; locked?: string[] }) {
  const box = useRef<HTMLDetailsElement>(null);
  const [picked, setPicked] = useState<string[]>(m.shared_with);
  const [find, setFind] = useState("");
  const [busy, start] = useTransition();
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current?.open && !box.current.contains(e.target as Node)) box.current.open = false; };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const toggle = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  const q = find.trim().toLowerCase();
  const shown = q ? team.filter((t) => t.name.toLowerCase().includes(q)) : team;
  function save(ids: string[]) {
    start(async () => {
      const r = await safe(() => saveTo(ids));
      if ("error" in r) return onError(r.error);
      if (box.current) box.current.open = false;
      setPicked(r.shared_with);
      const who = team.filter((a) => r.shared_with.includes(a.id)).map((a) => a.name).join(", ");
      onShared(r.shared_with, r.shared_with.length ? `"${m.title}" shared with ${who}.` : `Stopped sharing "${m.title}".`);
    });
  }
  return (
    <details className="mt-share" ref={box}>
      <summary className="btn-primary">{busy ? "Sharing…" : m.shared_with.length && !locked.length ? "Shared ✓" : "Share"}</summary>
      <div className="mt-share-box">
        <p className="mt-share-title">Share with</p>
        {team.length > 8 && <input className="mt-find" type="search" placeholder="Search people" value={find} onChange={(e) => setFind(e.target.value)} />}
        <div className="mt-share-list">
          {shown.map((a) => (
            <label key={a.id} className="mt-share-opt">
              <input type="checkbox" checked={picked.includes(a.id)} disabled={locked.includes(a.id)} onChange={() => toggle(a.id)} /> <span>{a.name}</span>
              {a.role && <span className="mt-share-role">{ROLE[a.role] ?? a.role}</span>}
            </label>
          ))}
          {!shown.length && <p className="mt-share-note">No one matches.</p>}
        </div>
        <p className="mt-share-note">{locked.length ? "People it’s already shared with stay ticked. " : ""}They&apos;ll see the key summary and full transcript.</p>
        <div className="mt-share-foot">
          {m.shared_with.length > 0 && !locked.length && <button type="button" className="link-btn" disabled={busy} onClick={() => save([])}>Stop sharing</button>}
          <button type="button" className="btn-primary" disabled={busy || !picked.length || (locked.length > 0 && picked.every((id) => locked.includes(id)))} onClick={() => save(picked)}>{busy ? "Sharing…" : m.shared_with.length && !locked.length ? "Update" : "Share"}</button>
        </div>
      </div>
    </details>
  );
}

// A meeting someone shared with me (account managers' "All" tab). I can share it with more people;
// the people it was already shared with stay.
function SharedRow({ m, team, onOpen, onShared, onError }: { m: SharedMeeting; team: Person[]; onOpen: () => void; onShared: (ids: string[], text: string) => void; onError: (text: string) => void }) {
  return (
    <li className="mt-row">
      <div className="mt-main">
        <button type="button" className="mt-title" onClick={onOpen}>{m.title}</button>
        <span className="mt-meta">{[when(m.started_at), length(m.started_at, m.ended_at)].filter(Boolean).join(" · ")}</span>
        {m.invitees.length > 0 && <span className="mt-meta">{people(m.invitees)}</span>}
      </div>
      <div className="mt-actions">
        <span className="mt-chip">Shared by {m.shared_by}</span>
        <button type="button" className="btn-secondary" onClick={onOpen}>View</button>
        <SharePicker m={m} team={team} onShared={onShared} onError={onError} locked={m.shared_with} saveTo={(ids) => shareSavedMeeting(m.id, ids)} />
      </div>
    </li>
  );
}

function SharedList({ shared, onOpen }: { shared: SharedMeeting[]; onOpen: (m: SharedMeeting) => void }) {
  if (!shared.length) {
    return (
      <section className="card empty-state">
        <h2>Nothing shared with you yet</h2>
        <p className="note">When someone shares a meeting with you, it shows up here with its key summary and transcript.</p>
      </section>
    );
  }
  return (
    <section className="card mt-list">
      <ul className="mt-rows">
        {shared.map((m) => (
          <li key={m.id} className="mt-row">
            <div className="mt-main">
              <button type="button" className="mt-title" onClick={() => onOpen(m)}>{m.title}</button>
              <span className="mt-meta">{[when(m.started_at), length(m.started_at, m.ended_at)].filter(Boolean).join(" · ")}</span>
              {m.invitees.length > 0 && <span className="mt-meta">{people(m.invitees)}</span>}
            </div>
            <div className="mt-actions">
              <span className="mt-chip">Shared by {m.shared_by}</span>
              <button type="button" className="btn-secondary" onClick={() => onOpen(m)}>View</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MeetingView({ meeting, onClose }: { meeting: Opened; onClose: () => void }) {
  const [view, setView] = useState<"summary" | "transcript">("summary");
  const [data, setData] = useState<{ summary: string | null; transcript: TranscriptLine[] } | null>(null);
  const [error, setError] = useState("");
  const [find, setFind] = useState("");
  useEffect(() => {
    let live = true;
    safe(() => loadMeeting(meeting.ref)).then((r) => {
      if (!live) return;
      if ("error" in r) setError(r.error); else setData({ summary: r.summary, transcript: r.transcript });
    });
    return () => { live = false; };
  }, [meeting.ref]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  // Same speaker's lines one after another become one block.
  const blocks: { speaker: string; time: string; text: string[] }[] = [];
  for (const l of data?.transcript ?? []) {
    const last = blocks[blocks.length - 1];
    if (last && last.speaker === l.speaker) last.text.push(l.text);
    else blocks.push({ speaker: l.speaker, time: l.time, text: [l.text] });
  }
  const q = find.trim().toLowerCase();
  const shown = q ? blocks.filter((b) => b.speaker.toLowerCase().includes(q) || b.text.some((t) => t.toLowerCase().includes(q))) : blocks;

  return (
    <div className="ag-modal" role="dialog" aria-modal="true" aria-label={meeting.title} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ag-form mt-view">
        <div className="ag-form-head">
          <div className="mt-view-head">
            <h2>{meeting.title}</h2>
            <span className="mt-meta">{[when(meeting.started), length(meeting.started, meeting.ended), meeting.by ? ("id" in meeting.ref ? `Shared by ${meeting.by}` : `Taken by ${meeting.by}`) : ""].filter(Boolean).join(" · ")}</span>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" size={18} /></button>
        </div>
        <div className="mt-tabs mt-view-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={view === "summary"} className={view === "summary" ? "is-on" : ""} onClick={() => setView("summary")}>Key summary</button>
          <button type="button" role="tab" aria-selected={view === "transcript"} className={view === "transcript" ? "is-on" : ""} onClick={() => setView("transcript")}>Transcript</button>
          {meeting.url && <a className="mt-fathom-link" href={meeting.url} target="_blank" rel="noopener noreferrer">Open in Fathom ↗</a>}
        </div>
        <div className="ag-form-body mt-view-body">
          {error ? <p className="mt-error" role="alert">{error}</p>
            : !data ? <p className="note">Loading from Fathom…</p>
            : view === "summary" ? (data.summary ? <Summary md={data.summary} /> : <p className="note">Fathom has no summary for this meeting yet. It's usually ready a few minutes after the call ends.</p>)
            : (
              <>
                <input className="mt-find" type="search" placeholder="Search the transcript" value={find} onChange={(e) => setFind(e.target.value)} />
                {!blocks.length && <p className="note">No transcript for this meeting.</p>}
                {blocks.length > 0 && !shown.length && <p className="note">Nothing matches “{find}”.</p>}
                <div className="mt-transcript">
                  {shown.map((b, n) => (
                    <div key={n} className="mt-line">
                      <span className="mt-line-who">{b.speaker} <span className="mt-line-time">{b.time}</span></span>
                      <p>{b.text.join(" ")}</p>
                    </div>
                  ))}
                </div>
              </>
            )}
        </div>
      </div>
    </div>
  );
}

// Fathom's summary is Markdown: headings, bullet lists, **bold** and [links](…) to moments in the
// recording. Turned into plain page elements (no raw HTML).
function inline(text: string) {
  const out: React.ReactNode[] = [];
  const re = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0, k = 0;
  for (let m; (m = re.exec(text)); ) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[2] ? <a key={k++} href={m[2]} target="_blank" rel="noopener noreferrer">{m[1]}</a> : <strong key={k++}>{m[3]}</strong>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
function Summary({ md }: { md: string }) {
  const nodes: React.ReactNode[] = [];
  let list: { depth: number; text: string }[] = [];
  const flush = () => {
    if (!list.length) return;
    nodes.push(<ul key={nodes.length}>{list.map((l, i) => <li key={i} style={l.depth ? { marginLeft: l.depth * 16 } : undefined}>{inline(l.text)}</li>)}</ul>);
    list = [];
  };
  for (const raw of md.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    const item = line.match(/^(\s*)(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (item) { list.push({ depth: Math.min(3, Math.floor(item[1].length / 2)), text: item[2] }); continue; }
    flush();
    const h = line.match(/^#{1,6}\s+(.*)$/);
    if (h) nodes.push(<h3 key={nodes.length}>{inline(h[1])}</h3>);
    else if (line.trim()) nodes.push(<p key={nodes.length}>{inline(line.trim())}</p>);
  }
  flush();
  return <div className="mt-summary">{nodes}</div>;
}
