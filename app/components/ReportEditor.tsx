"use client";

import { useEffect, useState, useTransition } from "react";
import type { RecsReport, ReportKind } from "@/lib/monthly-report";
import { ITEM_KIND, ITEMS, itemId, NO_EDITS, PAGES, pageId, type PageItems, type ReportEdits } from "@/lib/report-edits";
import { loadReportForEdit, saveReportEdits, type ReportForEdit } from "../(dashboard)/monthly-reports/actions";
import Icon from "./Icon";

// Edit a client's monthly report before sending it: hide pages or sections, add notes to pages,
// rewrite the written parts and add extra pages. The generated data stays as it is.

const ORDER: ReportKind[] = ["gmb", "gsc", "web", "ads", "meta", "leads", "ranks", "ai", "recs"];
const NAME: Record<ReportKind, string> = { gmb: "Google Business Profile", gsc: "Google Search Console", web: "Website Traffic (GA4)", ads: "Google Ads", meta: "Meta Ads", leads: "Lead Analysis", ranks: "Keyword Rank Report", ai: "AI Insights", recs: "Observations & Recommendations" };
type Tab = "pages" | "text" | "extra";
const STALE = "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and try again.";
async function safe<T>(call: () => Promise<T>): Promise<T | { error: string }> {
  try { return await call(); } catch { return { error: STALE }; }
}

export default function ReportEditor({ clientId, clientName, month, monthLabel, onClose }: { clientId: string; clientName: string; month: string; monthLabel: string; onClose: () => void }) {
  const [data, setData] = useState<ReportForEdit | null>(null);
  const [e, setE] = useState<ReportEdits>(NO_EDITS);
  const [tab, setTab] = useState<Tab>("pages");
  const [open, setOpen] = useState<ReportKind | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, start] = useTransition();

  useEffect(() => {
    safe(() => loadReportForEdit(clientId, month)).then((r) => {
      if ("error" in r) return setError(r.error);
      setData(r.report);
      setE(r.report.edits ?? NO_EDITS);
    });
  }, [clientId, month]);
  useEffect(() => {
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const change = (f: (x: ReportEdits) => ReportEdits) => { setSaved(false); setE((x) => f(x)); };
  const toggleHidden = (id: string) => change((x) => ({ ...x, hidden: x.hidden.includes(id) ? x.hidden.filter((h) => h !== id) : [...x.hidden, id] }));
  const setNote = (id: string, v: string) => change((x) => ({ ...x, notes: { ...x.notes, [id]: v } }));
  const recs: RecsReport | null = e.recs ?? data?.recs ?? null;
  const setRecs = (f: (r: RecsReport) => RecsReport) => recs && change((x) => ({ ...x, recs: f(recs) }));
  const insights = e.aiInsights ?? data?.aiInsights ?? null;
  const setInsights = (l: { title: string; body: string }[]) => change((x) => ({ ...x, aiInsights: l }));

  function save() {
    setError("");
    start(async () => {
      const r = await safe(() => saveReportEdits(clientId, month, e));
      if ("error" in r) setError(r.error); else setSaved(true);
    });
  }
  function reset() {
    if (!confirm("Remove all your changes to this report and go back to the generated version?")) return;
    start(async () => {
      const r = await safe(() => saveReportEdits(clientId, month, null));
      if ("error" in r) return setError(r.error);
      setE(NO_EDITS); setSaved(true);
    });
  }

  const kinds = ORDER.filter((k) => data?.kinds.includes(k));
  const pdf = `/monthly-reports/pdf?client=${clientId}&month=${month}`;

  return (
    <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="re-title" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) onClose(); }}>
      <div className="ag-form re-form">
        <div className="ag-form-head">
          <div>
            <h2 id="re-title">Edit report</h2>
            <p className="re-sub">{clientName} · {monthLabel}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>

        {!data ? (
          <div className="ag-form-body">{error ? <p className="field-error">{error}</p> : <p className="note">Loading the report…</p>}</div>
        ) : (
          <>
            <div className="re-tabs">
              <div className="seg" role="tablist">
                <button type="button" role="tab" aria-pressed={tab === "pages"} aria-selected={tab === "pages"} onClick={() => setTab("pages")}>Pages &amp; notes</button>
                {(recs || insights) && <button type="button" role="tab" aria-pressed={tab === "text"} aria-selected={tab === "text"} onClick={() => setTab("text")}>Written text</button>}
                <button type="button" role="tab" aria-pressed={tab === "extra"} aria-selected={tab === "extra"} onClick={() => setTab("extra")}>Extra pages{e.custom.length ? ` (${e.custom.length})` : ""}</button>
              </div>
            </div>

            <div className="ag-form-body re-body">
              {tab === "pages" && (
                <>
                  <p className="note">Untick what you don&apos;t want in this month&apos;s report, or add a note to a page. Open &quot;What&apos;s on this page&quot; to leave out single figures, charts, table columns or rows. Notes show at the bottom of the page as &quot;Note from your account team&quot;.</p>
                  {kinds.map((k) => {
                    const off = e.hidden.includes(`${k}:*`);
                    const notes = PAGES[k].filter((t) => e.notes[pageId(k, t)]).length;
                    const hidden = PAGES[k].filter((t) => e.hidden.includes(pageId(k, t))).length;
                    const parts = e.hidden.filter((h) => h.startsWith(`${k}:`) && h.includes("#") && !e.hidden.includes(h.split("#")[0])).length;
                    return (
                      <div key={k} className={`re-section${off ? " is-off" : ""}`}>
                        <div className="re-section-head">
                          <label className="re-check"><input type="checkbox" checked={!off} onChange={() => toggleHidden(`${k}:*`)} /><b>{NAME[k]}</b></label>
                          <span className="note">{off ? "Left out of this report" : [hidden && `${hidden} page${hidden > 1 ? "s" : ""} hidden`, parts && `${parts} item${parts > 1 ? "s" : ""} hidden`, notes && `${notes} note${notes > 1 ? "s" : ""}`].filter(Boolean).join(" · ")}</span>
                          {!off && <button type="button" className="btn-secondary btn-small" onClick={() => setOpen(open === k ? null : k)} aria-expanded={open === k}>{open === k ? "Close" : "Pages & notes"}</button>}
                        </div>
                        {open === k && !off && (
                          <ul className="re-pages">
                            {PAGES[k].map((t) => {
                              const id = pageId(k, t);
                              const shown = !e.hidden.includes(id);
                              return (
                                <li key={id}>
                                  <label className="re-check"><input type="checkbox" checked={shown} onChange={() => toggleHidden(id)} />{t}</label>
                                  {shown && ITEMS[id] && <PageParts id={id} hidden={e.hidden} toggle={toggleHidden} />}
                                  {shown && (
                                    <textarea rows={e.notes[id] ? 3 : 1} placeholder="Add a note to this page (optional)" value={e.notes[id] ?? ""} onChange={(ev) => setNote(id, ev.target.value)} maxLength={3000} />
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                  <p className="note re-hint">Pages only show in the PDF when there&apos;s data for them (e.g. Phone Calls, Google Reviews).</p>
                </>
              )}

              {tab === "text" && (
                <>
                  {recs && (
                    <fieldset>
                      <legend>Observations &amp; Recommendations {e.recs && <span className="re-edited">edited</span>}</legend>
                      <label className="ag-field">Summary<textarea rows={4} value={recs.summary} onChange={(ev) => setRecs((r) => ({ ...r, summary: ev.target.value }))} /></label>
                      <TextList label="What went well" items={recs.wins} onChange={(l) => setRecs((r) => ({ ...r, wins: l }))} add="+ Add a win" />
                      <div className="re-group">
                        <b>Observations</b>
                        {recs.observations.map((o, i) => (
                          <div key={i} className="re-item re-item-row">
                            <input placeholder="Area (e.g. SEO)" value={o.area} onChange={(ev) => setRecs((r) => ({ ...r, observations: r.observations.map((x, j) => (j === i ? { ...x, area: ev.target.value } : x)) }))} />
                            <textarea rows={2} placeholder="What we saw" value={o.text} onChange={(ev) => setRecs((r) => ({ ...r, observations: r.observations.map((x, j) => (j === i ? { ...x, text: ev.target.value } : x)) }))} />
                            <Remove onClick={() => setRecs((r) => ({ ...r, observations: r.observations.filter((_, j) => j !== i) }))} />
                          </div>
                        ))}
                        <button type="button" className="re-add" onClick={() => setRecs((r) => ({ ...r, observations: [...r.observations, { area: "", text: "" }] }))}>+ Add an observation</button>
                      </div>
                      <div className="re-group">
                        <b>Recommendations</b>
                        {recs.recommendations.map((x, i) => {
                          const upd = (p: Partial<typeof x>) => setRecs((r) => ({ ...r, recommendations: r.recommendations.map((y, j) => (j === i ? { ...y, ...p } : y)) }));
                          return (
                            <div key={i} className="re-item re-rec">
                              <div className="re-rec-top">
                                <input placeholder="Title" value={x.title} onChange={(ev) => upd({ title: ev.target.value })} />
                                <select value={x.priority} onChange={(ev) => upd({ priority: ev.target.value as typeof x.priority })} aria-label="Priority">
                                  <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
                                </select>
                                <input className="re-area" placeholder="Area" value={x.area} onChange={(ev) => upd({ area: ev.target.value })} />
                                <Remove onClick={() => setRecs((r) => ({ ...r, recommendations: r.recommendations.filter((_, j) => j !== i) }))} />
                              </div>
                              <textarea rows={2} placeholder="Why" value={x.why} onChange={(ev) => upd({ why: ev.target.value })} />
                              <textarea rows={2} placeholder="Action" value={x.action} onChange={(ev) => upd({ action: ev.target.value })} />
                            </div>
                          );
                        })}
                        <button type="button" className="re-add" onClick={() => setRecs((r) => ({ ...r, recommendations: [...r.recommendations, { title: "", why: "", action: "", priority: "medium", area: "" }] }))}>+ Add a recommendation</button>
                      </div>
                      <TextList label="Focus for next month" items={recs.nextMonth} onChange={(l) => setRecs((r) => ({ ...r, nextMonth: l }))} add="+ Add a focus point" />
                      {e.recs && <button type="button" className="re-undo" onClick={() => change((x) => { const { recs: _drop, ...rest } = x; return rest as ReportEdits; })}>Undo text changes in this section</button>}
                    </fieldset>
                  )}
                  {insights && (
                    <fieldset>
                      <legend>AI Visibility Recommendations {e.aiInsights && <span className="re-edited">edited</span>}</legend>
                      {insights.map((it, i) => (
                        <div key={i} className="re-item">
                          <div className="re-item-row">
                            <input placeholder="Title" value={it.title} onChange={(ev) => setInsights(insights.map((x, j) => (j === i ? { ...x, title: ev.target.value } : x)))} />
                            <Remove onClick={() => setInsights(insights.filter((_, j) => j !== i))} />
                          </div>
                          <textarea rows={3} value={it.body} onChange={(ev) => setInsights(insights.map((x, j) => (j === i ? { ...x, body: ev.target.value } : x)))} />
                        </div>
                      ))}
                      <button type="button" className="re-add" onClick={() => setInsights([...insights, { title: "", body: "" }])}>+ Add a recommendation</button>
                      {e.aiInsights && <button type="button" className="re-undo" onClick={() => change((x) => { const { aiInsights: _drop, ...rest } = x; return rest as ReportEdits; })}>Undo text changes in this section</button>}
                    </fieldset>
                  )}
                  <p className="note re-hint">If you generate this month again, the newly written text replaces your changes to it.</p>
                </>
              )}

              {tab === "extra" && (
                <>
                  <p className="note">Add your own pages, for example work done this month or plans. They come after the other sections and are listed on the contents page.</p>
                  {e.custom.map((c, i) => (
                    <div key={c.id} className="re-item">
                      <div className="re-item-row">
                        <input placeholder="Page title (e.g. Work completed this month)" value={c.title} onChange={(ev) => change((x) => ({ ...x, custom: x.custom.map((y, j) => (j === i ? { ...y, title: ev.target.value } : y)) }))} />
                        <Remove onClick={() => change((x) => ({ ...x, custom: x.custom.filter((_, j) => j !== i) }))} />
                      </div>
                      <textarea rows={6} placeholder="Text for this page. Press Enter for a new line." value={c.body} onChange={(ev) => change((x) => ({ ...x, custom: x.custom.map((y, j) => (j === i ? { ...y, body: ev.target.value } : y)) }))} />
                    </div>
                  ))}
                  <button type="button" className="re-add" onClick={() => change((x) => ({ ...x, custom: [...x.custom, { id: `p${Date.now().toString(36)}`, title: "", body: "" }] }))}>+ Add a page</button>
                </>
              )}
              {error && <p className="field-error" role="alert">{error}</p>}
            </div>

            <div className="ag-form-foot">
              <button type="button" className="ag-delete" onClick={reset} disabled={busy}>Reset to original</button>
              {saved && <span className="re-saved" role="status">Saved. <a href={pdf} target="_blank" rel="noreferrer">Open PDF ↗</a></span>}
              <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
              <button type="button" className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Remove({ onClick }: { onClick: () => void }) {
  return <button type="button" className="re-remove" onClick={onClick} aria-label="Remove">✕</button>;
}

function TextList({ label, items, onChange, add }: { label: string; items: string[]; onChange: (l: string[]) => void; add: string }) {
  return (
    <div className="re-group">
      <b>{label}</b>
      {items.map((t, i) => (
        <div key={i} className="re-item-row">
          <textarea rows={2} value={t} onChange={(ev) => onChange(items.map((x, j) => (j === i ? ev.target.value : x)))} />
          <Remove onClick={() => onChange(items.filter((_, j) => j !== i))} />
        </div>
      ))}
      <button type="button" className="re-add" onClick={() => onChange([...items, ""])}>{add}</button>
    </div>
  );
}

// What's on one page (figures, charts and tables, table columns and rows): untick to leave it out.
function PageParts({ id, hidden, toggle }: { id: string; hidden: string[]; toggle: (id: string) => void }) {
  const items = ITEMS[id];
  const off = (Object.keys(items) as (keyof PageItems)[]).reduce((n, k) => n + (items[k] ?? []).filter((x) => hidden.includes(itemId(id, k, x))).length, 0);
  const [open, setOpen] = useState(off > 0);
  return (
    <div className="re-parts">
      <button type="button" className="re-parts-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? "▾" : "▸"} What&apos;s on this page{off ? <span className="re-parts-off"> · {off} hidden</span> : null}
      </button>
      {open && (Object.keys(ITEM_KIND) as (keyof PageItems)[]).filter((k) => items[k]?.length).map((k) => (
        <div key={k} className="re-parts-group">
          <span className="re-parts-label">{ITEM_KIND[k]}</span>
          <div className="re-parts-list">
            {items[k]!.map((x) => {
              const hid = itemId(id, k, x);
              const shown = !hidden.includes(hid);
              return (
                <label key={hid} className={`re-chip${shown ? "" : " is-off"}`}>
                  <input type="checkbox" checked={shown} onChange={() => toggle(hid)} />{x}
                </label>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
