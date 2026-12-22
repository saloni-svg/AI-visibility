"use client";

import { useRouter } from "next/navigation";
import { Fragment, useMemo, useState, useTransition } from "react";
import { notAnswered, reasonText, VOICE_PERIODS, type VoiceCall, type VoiceCallDetail, type VoiceOption, type VoicePeriod } from "@/lib/vapi-shared";
import { connectVapiKey, disconnectVapiKey, loadVoiceCall, loadVoiceCalls } from "../(dashboard)/voice-agent/actions";

async function safe<T>(call: () => Promise<T>): Promise<T | { error: string }> {
  try { return await call(); } catch { return { error: "Something went wrong. Reload the page and try again." }; }
}
const dur = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
const money = (n: number) => `$${n.toFixed(2)}`;
const TYPE = { inbound: "Inbound", outbound: "Outbound", web: "Web call" } as const;

type Props = {
  connected: boolean; connectedBy: string | null; connectedAt: string | null; canConnect: boolean;
  initial: VoiceCall[] | null; assistants: VoiceOption[]; numbers: VoiceOption[]; initialError: string | null;
};

export default function VoiceAgent(p: Props) {
  if (!p.connected) return <Connect canConnect={p.canConnect} />;
  return <Calls {...p} />;
}

function Connect({ canConnect }: { canConnect: boolean }) {
  const router = useRouter();
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  if (!canConnect) return <section className="card empty-state"><h2>Vapi isn&apos;t connected yet</h2><p className="note">Ask an owner or admin to connect DigitalRYZE&apos;s Vapi account here.</p></section>;
  return (
    <section className="card va-connect">
      <h2>Connect Vapi</h2>
      <p className="note">In Vapi, open <b>Organization › API Keys</b> and copy the <b>Private API key</b>. Paste it here once: everyone who can open this page then sees the calls.</p>
      <form onSubmit={(e) => { e.preventDefault(); setError(""); start(async () => { const r = await safe(() => connectVapiKey(key)); if ("error" in r) setError(r.error); else router.refresh(); }); }}>
        <input className="va-input" type="password" autoComplete="off" placeholder="Vapi private API key" value={key} onChange={(e) => setKey(e.target.value)} required />
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Checking…" : "Connect Vapi"}</button>
      </form>
      {error && <p className="field-error" role="alert">{error}</p>}
    </section>
  );
}

function Calls({ connectedBy, connectedAt, canConnect, initial, assistants, numbers, initialError }: Props) {
  const router = useRouter();
  const [period, setPeriod] = useState<VoicePeriod>("d30");
  const [calls, setCalls] = useState<VoiceCall[]>(initial ?? []);
  const [error, setError] = useState(initialError ?? "");
  const [loading, start] = useTransition();
  const [f, setF] = useState({ assistant: "", type: "", result: "", q: "" });
  const [open, setOpen] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, VoiceCallDetail | { error: string }>>({});
  const [show, setShow] = useState(50);
  const names = useMemo(() => new Map(assistants.map((a) => [a.id, a.name])), [assistants]);
  const lines = useMemo(() => new Map(numbers.map((a) => [a.id, a.name])), [numbers]);

  function reload(p: VoicePeriod) {
    setPeriod(p); setShow(50);
    start(async () => {
      const r = await safe(() => loadVoiceCalls(p));
      if ("error" in r) setError(r.error); else { setError(""); setCalls(r.calls); }
    });
  }
  async function toggle(id: string) {
    if (open === id) return setOpen(null);
    setOpen(id);
    if (!details[id]) {
      const r = await safe(() => loadVoiceCall(id));
      setDetails((d) => ({ ...d, [id]: "error" in r ? { error: r.error } : r.call }));
    }
  }

  const list = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return calls.filter((c) => (!f.assistant || c.assistantId === f.assistant) && (!f.type || c.type === f.type)
      && (!f.result || (f.result === "answered" ? !notAnswered(c) : notAnswered(c)))
      && (!q || [c.caller, c.callerName, c.summary, names.get(c.assistantId ?? "")].some((x) => x?.toLowerCase().includes(q))));
  }, [calls, f, names]);
  const stats = useMemo(() => {
    const ans = list.filter((c) => !notAnswered(c));
    const talk = ans.reduce((s, c) => s + c.seconds, 0);
    return { total: list.length, answered: ans.length, avg: ans.length ? Math.round(talk / ans.length) : 0, talk, cost: list.reduce((s, c) => s + (c.cost ?? 0), 0),
      inbound: list.filter((c) => c.type === "inbound").length, outbound: list.filter((c) => c.type === "outbound").length };
  }, [list]);

  return (
    <>
      <div className="va-bar">
        <span className="va-conn"><span className="va-dot" aria-hidden="true" />Connected to Vapi{connectedBy ? ` by ${connectedBy}` : ""}{connectedAt ? ` · ${new Date(connectedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}</span>
        <span className="va-bar-right">
          <button type="button" className="btn-secondary btn-small" onClick={() => reload(period)} disabled={loading}>{loading ? "Loading…" : "Refresh"}</button>
          {canConnect && <button type="button" className="btn-secondary btn-small" onClick={() => { if (confirm("Disconnect Vapi? Nobody will see calls here until it's connected again.")) start(async () => { const r = await safe(() => disconnectVapiKey()); if ("error" in r) setError(r.error); else router.refresh(); }); }}>Disconnect</button>}
        </span>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}

      <section className="va-kpis">
        <Kpi label="Total calls" value={String(stats.total)} sub={`${stats.inbound} inbound · ${stats.outbound} outbound`} />
        <Kpi label="Answered" value={String(stats.answered)} sub={stats.total ? `${Math.round((stats.answered / stats.total) * 100)}% of calls` : "No calls yet"} />
        <Kpi label="Avg. call length" value={stats.answered ? dur(stats.avg) : "–"} sub="Answered calls" />
        <Kpi label="Total talk time" value={dur(stats.talk)} sub={VOICE_PERIODS[period]} />
        <Kpi label="Cost" value={money(stats.cost)} sub={stats.total ? `${money(stats.cost / stats.total)} a call` : "Vapi charges"} />
      </section>

      <section className="card ag-list">
        <div className="ag-list-head"><h2>Call log <span className="muted">({list.length})</span></h2></div>
        <div className="va-filters">
          <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Search number, name or summary…" aria-label="Search calls" />
          <select value={period} onChange={(e) => reload(e.target.value as VoicePeriod)} aria-label="Period">
            {Object.entries(VOICE_PERIODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select value={f.assistant} onChange={(e) => setF({ ...f, assistant: e.target.value })} aria-label="Assistant">
            <option value="">All assistants</option>
            {assistants.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} aria-label="Call type">
            <option value="">All call types</option>
            <option value="inbound">Inbound</option><option value="outbound">Outbound</option><option value="web">Web call</option>
          </select>
          <select value={f.result} onChange={(e) => setF({ ...f, result: e.target.value })} aria-label="Result">
            <option value="">All results</option><option value="answered">Answered</option><option value="missed">Not answered</option>
          </select>
        </div>
        <div className="ag-table-wrap">
          <table className="ag-table va-table">
            <thead><tr><th>When</th><th>Caller</th><th>Assistant</th><th>Type</th><th>Length</th><th>Result</th><th>Cost</th><th aria-label="Open" /></tr></thead>
            <tbody>
              {list.slice(0, show).map((c) => (
                <Fragment key={c.id}>
                  <tr className={`va-row${open === c.id ? " is-open" : ""}`} onClick={() => toggle(c.id)}>
                    <td className="va-when">{when(c.at)}</td>
                    <td><b>{c.callerName || c.caller || (c.type === "web" ? "Web visitor" : "Unknown")}</b>{c.callerName && c.caller && <span className="va-sub">{c.caller}</span>}</td>
                    <td>{names.get(c.assistantId ?? "") ?? "—"}{c.phoneNumberId && lines.get(c.phoneNumberId) && <span className="va-sub">{lines.get(c.phoneNumberId)}</span>}</td>
                    <td><span className={`va-type va-${c.type}`}>{TYPE[c.type]}</span></td>
                    <td>{c.seconds ? dur(c.seconds) : "—"}</td>
                    <td><span className={`va-result${notAnswered(c) ? " is-missed" : ""}`}>{reasonText(c.endedReason)}</span>{c.success && <span className={`va-success${/^(true|pass|yes|[7-9]|10)/i.test(c.success) ? " is-good" : /^(false|fail|no|[0-4]$)/i.test(c.success) ? " is-bad" : ""}`}>Success: {c.success}</span>}</td>
                    <td>{c.cost != null ? money(c.cost) : "—"}</td>
                    <td className="va-chev" aria-hidden="true">{open === c.id ? "▴" : "▾"}</td>
                  </tr>
                  {open === c.id && <tr className="va-detail-row"><td colSpan={8}><Detail d={details[c.id]} call={c} /></td></tr>}
                </Fragment>
              ))}
              {!list.length && <tr><td colSpan={8} className="va-empty">{loading ? "Loading calls…" : "No calls in this period."}</td></tr>}
            </tbody>
          </table>
        </div>
        {list.length > show && <div className="va-more"><button type="button" className="btn-secondary btn-small" onClick={() => setShow((n) => n + 50)}>Show 50 more</button></div>}
      </section>
    </>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub: string }) {
  return <div className="card va-kpi"><span className="ag-kpi-label">{label}</span><span className="ag-kpi-value">{value}</span><p className="ag-kpi-sub note">{sub}</p></div>;
}

function Detail({ d, call }: { d: VoiceCallDetail | { error: string } | undefined; call: VoiceCall }) {
  if (!d) return <p className="note va-pad">Loading the call…</p>;
  if ("error" in d) return <p className="field-error va-pad">{d.error}</p>;
  const stamp = (s: number | null) => (s == null ? "" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);
  return (
    <div className="va-detail">
      <div className="va-detail-side">
        <h3>Summary</h3>
        <p>{d.summary || "No summary for this call."}</p>
        {d.recordingUrl ? (<><h3>Recording</h3><audio controls preload="none" src={d.recordingUrl} className="va-audio" /></>) : <p className="note">No recording for this call.</p>}
        <dl className="va-facts">
          <div><dt>Started</dt><dd>{new Date(call.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</dd></div>
          <div><dt>Length</dt><dd>{call.seconds ? dur(call.seconds) : "—"}</dd></div>
          <div><dt>Ended</dt><dd>{reasonText(call.endedReason)}</dd></div>
          <div><dt>Cost</dt><dd>{call.cost != null ? money(call.cost) : "—"}{d.costBreakdown && Object.keys(d.costBreakdown).length > 0 && <span className="va-sub">{Object.entries(d.costBreakdown).map(([k, v]) => `${k.toUpperCase()} ${money(v)}`).join(" · ")}</span>}</dd></div>
        </dl>
      </div>
      <div className="va-transcript">
        <h3>Transcript</h3>
        {d.transcript.length ? (
          <ul>
            {d.transcript.map((m, i) => (
              <li key={i} className={`va-msg va-msg-${m.role}`}>
                <span className="va-who">{m.role === "assistant" ? "Assistant" : "Caller"}{m.at != null && <time>{stamp(m.at)}</time>}</span>
                <p>{m.text}</p>
              </li>
            ))}
          </ul>
        ) : d.transcriptText ? <pre className="va-pre">{d.transcriptText}</pre> : <p className="note">No transcript for this call.</p>}
      </div>
    </div>
  );
}
