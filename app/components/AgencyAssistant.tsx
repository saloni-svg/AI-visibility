"use client";

import "./agency-assistant.css";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { askAgencyAssistant } from "../(dashboard)/agency/assistant-actions";

// The Agency assistant: a chat bubble on the Agency pages (Agency dashboard, Task management, Sales
// overview, Monthly reports) that answers questions from the agency's data. The conversation is kept
// while you move between those pages, and cleared with "New chat".

type Turn = { role: "user" | "assistant"; content: string; error?: boolean };
const PAGES = ["/agency", "/monthly-reports"];
const SUGGESTIONS = [
  "Which clients are at risk and why?",
  "Which tasks are late, and who has them?",
  "How many proposals did we send last month, and how many were won?",
  "Summarise last month's reports: which clients improved most?",
];
const STORE = "ryzeiq-assistant";

export default function AgencyAssistant() {
  const path = usePathname() ?? "";
  const show = PAGES.some((p) => path === p || path.startsWith(`${p}/`)) && !path.startsWith("/monthly-reports/pdf");
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // Keep the chat while moving between pages (this browser tab only).
  useEffect(() => {
    try { const s = sessionStorage.getItem(STORE); if (s) setTurns(JSON.parse(s)); } catch { /* none */ }
  }, []);
  useEffect(() => {
    try { sessionStorage.setItem(STORE, JSON.stringify(turns.slice(-30))); } catch { /* full */ }
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [turns, busy]);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);

  async function ask(q = text) {
    const question = q.trim();
    if (!question || busy) return;
    const next: Turn[] = [...turns.filter((t) => !t.error), { role: "user", content: question }];
    setTurns(next); setText(""); setBusy(true);
    let r: Awaited<ReturnType<typeof askAgencyAssistant>>;
    try { r = await askAgencyAssistant(next.map(({ role, content }) => ({ role, content }))); }
    catch { r = { error: "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and ask again." }; }
    setBusy(false);
    setTurns([...next, "error" in r ? { role: "assistant", content: r.error, error: true } : { role: "assistant", content: r.answer }]);
  }

  if (!show) return null;
  return (
    <>
      {open && (
        <section className="aa-panel" role="dialog" aria-label="Ask RyzeIQ">
          <header className="aa-head">
            <div>
              <b>Ask RyzeIQ</b>
              <small>Clients · Tasks · Sales · Monthly reports</small>
            </div>
            {turns.length > 0 && <button type="button" className="aa-new" onClick={() => setTurns([])} disabled={busy}>New chat</button>}
            <button type="button" className="aa-x" onClick={() => setOpen(false)} aria-label="Close">✕</button>
          </header>
          <div className="aa-list" ref={list}>
            {turns.length === 0 && (
              <div className="aa-empty">
                <p>Ask anything about your clients, tasks, sales or monthly reports.</p>
                <p className="aa-try">Try:</p>
                {SUGGESTIONS.map((s) => <button key={s} type="button" className="aa-chip" onClick={() => ask(s)}>{s}</button>)}
              </div>
            )}
            {turns.map((t, i) => (
              <div key={i} className={`aa-msg aa-${t.role}${t.error ? " is-error" : ""}`}>{t.content}</div>
            ))}
            {busy && <div className="aa-msg aa-assistant aa-typing" aria-label="Thinking"><span /><span /><span /></div>}
          </div>
          <form className="aa-form" onSubmit={(e) => { e.preventDefault(); ask(); }}>
            <textarea ref={input} rows={1} value={text} placeholder="Type your question…" maxLength={2000}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(); } }} />
            <button type="submit" className="aa-send" disabled={busy || !text.trim()}>Send</button>
          </form>
        </section>
      )}
      <button type="button" className={`aa-bubble${open ? " is-open" : ""}`} onClick={() => setOpen(!open)} aria-label={open ? "Close the assistant" : "Ask RyzeIQ"} aria-expanded={open}>
        {open ? (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        ) : (
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-5.1A8 8 0 1 1 21 12z" /><path d="M8.5 11h.01M12 11h.01M15.5 11h.01" strokeWidth="2.6" /></svg>
        )}
      </button>
    </>
  );
}
