"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import type { FathomMeeting, Invitee, SharedMeeting, TranscriptLine } from "@/lib/fathom-shared";
import Icon from "./Icon";
import { disconnectMyFathom, loadMeeting, loadMyMeetings, shareMeeting } from "../(dashboard)/agency/meetings/actions";

type Manager = { id: string; name: string };
type Flash = { ok: boolean; text: string } | null;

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

export default function Meetings({ connected, configured, managers, shared, isManager, flash }: { connected: boolean; configured: boolean; managers: Manager[]; shared: SharedMeeting[]; isManager: boolean; flash: Flash }) {
  const router = useRouter();
  const showShared = isManager || shared.length > 0;
  const [tab, setTab] = useState<"mine" | "shared">(isManager && !connected && shared.length ? "shared" : "mine");
  const [msg, setMsg] = useState<Flash>(flash);
  const [open, setOpen] = useState<{ title: string; started: string | null; ended: string | null; url: string | null; ref: { recording_id: number } | { id: string }; by?: string } | null>(null);

  // Drop ?fathom=… from the address so a reload doesn't show the message again.
  useEffect(() => { if (flash) router.replace("/agency/meetings", { scroll: false }); }, [flash, router]);

  return (
    <>
      {msg && <p className={`mt-flash ${msg.ok ? "is-ok" : "is-error"}`} role="status">{msg.text} <button type="button" className="link-btn" onClick={() => setMsg(null)}>Dismiss</button></p>}
      {showShared && (
        <div className="mt-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "mine"} className={tab === "mine" ? "is-on" : ""} onClick={() => setTab("mine")}>My meetings</button>
          <button type="button" role="tab" aria-selected={tab === "shared"} className={tab === "shared" ? "is-on" : ""} onClick={() => setTab("shared")}>Shared with me{shared.length ? <span className="mt-count">{shared.length}</span> : null}</button>
        </div>
      )}
      {tab === "mine"
        ? <MyMeetings connected={connected} configured={configured} managers={managers} onOpen={(m) => setOpen({ title: m.title, started: m.started_at, ended: m.ended_at, url: m.url, ref: { recording_id: m.recording_id } })} onMsg={setMsg} />
        : <SharedList shared={shared} onOpen={(m) => setOpen({ title: m.title, started: m.started_at, ended: m.ended_at, url: m.fathom_url, ref: { id: m.id }, by: m.shared_by })} />}
      {open && <MeetingView meeting={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function MyMeetings({ connected, configured, managers, onOpen, onMsg }: { connected: boolean; configured: boolean; managers: Manager[]; onOpen: (m: FathomMeeting) => void; onMsg: (m: Flash) => void }) {
  const router = useRouter();
  const [meetings, setMeetings] = useState<FathomMeeting[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(connected);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();

  const load = useCallback(async (cursor: string | null) => {
    setLoading(true);
    setError("");
    const r = await safe(() => loadMyMeetings(cursor));
    setLoading(false);
    if ("error" in r) return setError(r.error);
    setMeetings((x) => (cursor ? [...x, ...r.meetings] : r.meetings));
    setNext(r.next);
  }, []);
  useEffect(() => { if (connected) load(null); }, [connected, load]);

  if (!configured && !connected) {
    return (
      <section className="card empty-state">
        <h2>Fathom isn&apos;t set up yet</h2>
        <p className="note">The owner needs to add RyzeIQ as an app in Fathom first. Once that&apos;s done, a Connect Fathom button shows here.</p>
      </section>
    );
  }
  if (!connected) {
    return (
      <section className="card empty-state mt-connect">
        <h2>Connect your Fathom account</h2>
        <p className="note">See your meeting recordings here and share any meeting with an account manager. You only see meetings you recorded or that were shared with you in Fathom.</p>
        <a className="btn-primary" href="/fathom/connect">Connect Fathom</a>
      </section>
    );
  }

  function disconnect() {
    if (!confirm("Disconnect Fathom? Meetings you already shared stay shared.")) return;
    start(async () => {
      const r = await safe(() => disconnectMyFathom());
      if ("error" in r) return onMsg({ ok: false, text: r.error });
      router.refresh();
    });
  }

  return (
    <section className="card mt-list">
      <div className="mt-list-head">
        <span className="mt-status"><Icon name="check" size={14} /> Connected to Fathom</span>
        <span>
          <button type="button" className="link-btn" onClick={() => load(null)} disabled={loading}>Refresh</button>
          <button type="button" className="link-btn" onClick={disconnect} disabled={busy}>Disconnect</button>
        </span>
      </div>
      {error && <p className="mt-error" role="alert">{error}</p>}
      {!loading && !error && !meetings.length && <p className="note mt-empty">No meetings in your Fathom yet.</p>}
      <ul className="mt-rows">
        {meetings.map((m) => (
          <MeetingRow key={m.recording_id} m={m} managers={managers} onOpen={() => onOpen(m)}
            onShared={(ids, text) => { setMeetings((x) => x.map((y) => (y.recording_id === m.recording_id ? { ...y, shared_with: ids } : y))); onMsg({ ok: true, text }); }}
            onError={(text) => onMsg({ ok: false, text })} />
        ))}
      </ul>
      {loading && <p className="note mt-empty">Loading your meetings…</p>}
      {next && !loading && <button type="button" className="btn-secondary mt-more" onClick={() => load(next)}>Load more</button>}
    </section>
  );
}

function MeetingRow({ m, managers, onOpen, onShared, onError }: { m: FathomMeeting; managers: Manager[]; onOpen: () => void; onShared: (ids: string[], text: string) => void; onError: (text: string) => void }) {
  const names = new Map(managers.map((a) => [a.id, a.name]));
  const sharedNames = m.shared_with.map((id) => names.get(id)).filter(Boolean) as string[];
  return (
    <li className="mt-row">
      <div className="mt-main">
        <button type="button" className="mt-title" onClick={onOpen}>{m.title}</button>
        <span className="mt-meta">{[when(m.started_at), length(m.started_at, m.ended_at)].filter(Boolean).join(" · ")}</span>
        {m.invitees.length > 0 && <span className="mt-meta">{people(m.invitees)}</span>}
      </div>
      <div className="mt-actions">
        {sharedNames.length > 0 && <span className="mt-chip" title={`Shared with ${sharedNames.join(", ")}`}>Shared with {sharedNames.join(", ")}</span>}
        <button type="button" className="btn-secondary" onClick={onOpen}>View</button>
        <SharePicker m={m} managers={managers} onShared={onShared} onError={onError} />
      </div>
    </li>
  );
}

// "Share" dropdown: tick account managers, then Share. Unticking everyone stops sharing.
function SharePicker({ m, managers, onShared, onError }: { m: FathomMeeting; managers: Manager[]; onShared: (ids: string[], text: string) => void; onError: (text: string) => void }) {
  const box = useRef<HTMLDetailsElement>(null);
  const [picked, setPicked] = useState<string[]>(m.shared_with);
  const [busy, start] = useTransition();
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current?.open && !box.current.contains(e.target as Node)) box.current.open = false; };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const toggle = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  function save(ids: string[]) {
    start(async () => {
      const { shared_with: _, ...meeting } = m;
      const r = await safe(() => shareMeeting(meeting, ids));
      if ("error" in r) return onError(r.error);
      if (box.current) box.current.open = false;
      setPicked(r.shared_with);
      const who = managers.filter((a) => r.shared_with.includes(a.id)).map((a) => a.name).join(", ");
      onShared(r.shared_with, r.shared_with.length ? `"${m.title}" shared with ${who}.` : `Stopped sharing "${m.title}".`);
    });
  }
  return (
    <details className="mt-share" ref={box}>
      <summary className="btn-primary">{busy ? "Sharing…" : m.shared_with.length ? "Shared ✓" : "Share"}</summary>
      <div className="mt-share-box">
        {managers.length ? (
          <>
            <p className="mt-share-title">Share with account managers</p>
            {managers.map((a) => (
              <label key={a.id} className="mt-share-opt">
                <input type="checkbox" checked={picked.includes(a.id)} onChange={() => toggle(a.id)} /> {a.name}
              </label>
            ))}
            <p className="mt-share-note">They&apos;ll see the key summary and full transcript.</p>
            <div className="mt-share-foot">
              {m.shared_with.length > 0 && <button type="button" className="link-btn" disabled={busy} onClick={() => save([])}>Stop sharing</button>}
              <button type="button" className="btn-primary" disabled={busy || !picked.length} onClick={() => save(picked)}>{busy ? "Sharing…" : m.shared_with.length ? "Update" : "Share"}</button>
            </div>
          </>
        ) : (
          <p className="mt-share-note">No account managers yet. The owner can set someone&apos;s role to Account manager in Profile › Users.</p>
        )}
      </div>
    </details>
  );
}

function SharedList({ shared, onOpen }: { shared: SharedMeeting[]; onOpen: (m: SharedMeeting) => void }) {
  if (!shared.length) {
    return (
      <section className="card empty-state">
        <h2>Nothing shared with you yet</h2>
        <p className="note">When someone shares a Fathom meeting with you, it shows up here with its summary and transcript.</p>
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

function MeetingView({ meeting, onClose }: { meeting: { title: string; started: string | null; ended: string | null; url: string | null; ref: { recording_id: number } | { id: string }; by?: string }; onClose: () => void }) {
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
            <span className="mt-meta">{[when(meeting.started), length(meeting.started, meeting.ended), meeting.by ? `Shared by ${meeting.by}` : ""].filter(Boolean).join(" · ")}</span>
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
