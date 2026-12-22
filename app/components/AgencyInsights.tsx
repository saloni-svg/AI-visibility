"use client";

import { useMemo, useState } from "react";
import { agencyMetrics } from "@/lib/agency-metrics";
import type { AgencyClient } from "@/lib/agency-shared";
import type { AdvisorReport } from "@/lib/agency";
import { askAgencyAdvisor } from "../(dashboard)/agency/actions";
import Icon from "./Icon";

const PERIODS = [{ key: "30", label: "30 days" }, { key: "90", label: "90 days" }, { key: "365", label: "12 months" }] as const;
const pct = (v: number | null) => (v == null ? "–" : `${Math.round(v * 1000) / 10}%`);
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-GB", { month: "short" });
const SUGGESTIONS = ["What is our churn rate and why?", "Which clients are most likely to leave?", "Which services do our longest clients use?"];

// Agency insights: new clients, churn, retention, growth and lifetime from the client list,
// a 12-month chart, and an AI advisor that reads the numbers and answers questions.
export default function AgencyInsights({ clients, mine = false }: { clients: AgencyClient[]; mine?: boolean }) {
  const m = useMemo(() => agencyMetrics(clients), [clients]);
  const [period, setPeriod] = useState<"30" | "90" | "365">("90");
  const p = m.periods[period];
  const peak = Math.max(1, ...m.monthly.map((r) => Math.max(r.newClients, r.churned)));

  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<AdvisorReport | null>(null);
  async function ask(q = question) {
    setBusy(true); setError("");
    const r = await askAgencyAdvisor(q, mine);
    setBusy(false);
    if ("error" in r) return setError(r.error);
    setReport(r.report);
  }

  return (
    <section className="ag-insights">
      <div className="card ag-panel ag-metrics">
        <div className="ag-insights-head">
          <div>
            <h2>Agency insights</h2>
            <p className="note">From start dates, end dates and statuses in your client list.</p>
          </div>
          <div className="seg" role="group" aria-label="Period">
            {PERIODS.map((x) => <button key={x.key} type="button" aria-pressed={period === x.key} onClick={() => setPeriod(x.key)}>{x.label}</button>)}
          </div>
        </div>
        <div className="ag-mgrid">
          <Metric label="New clients" value={String(p.newClients)} sub={p.newNames.slice(0, 3).join(", ") || "None started"} />
          <Metric label="Churned clients" value={String(p.churned)} sub={p.churnedNames.slice(0, 3).join(", ") || "None ended"} />
          <Metric label="Churn rate" value={pct(p.churnRate)} sub={`${p.churned} churned ÷ ${p.newClients} new clients`} tone={p.churnRate && p.churnRate > 0.1 ? "bad" : undefined} />
          <Metric label="Retention rate" value={pct(p.retentionRate)} sub={p.newClients ? "100% minus churn rate" : "No new clients in the period"} />
          <Metric label="Net growth" value={`${p.netGrowth > 0 ? "+" : ""}${p.netGrowth}`} sub={p.growthRate == null ? `${p.activeNow} active now` : `${pct(p.growthRate)} · ${p.activeNow} active now`} tone={p.netGrowth < 0 ? "bad" : p.netGrowth > 0 ? "good" : undefined} />
          <Metric label="Avg. client lifetime" value={p.avgLifetimeMonths != null ? `${p.avgLifetimeMonths} mo` : "–"}
            sub={p.avgLifetimeMonths != null
              ? `1 ÷ ${pct(p.churnRate)} churn × ${PERIODS.find((x) => x.key === period)!.label}${p.avgLifetimeMonths >= 24 ? ` · about ${Math.round(p.avgLifetimeMonths / 12 * 10) / 10} years` : ""}`
              : p.newClients ? "No clients churned in the period" : "No new clients in the period"} />
        </div>
        <div className="ag-months" role="img" aria-label="New and churned clients per month, last 12 months">
          {m.monthly.map((r) => (
            <div key={r.month} className="ag-month" title={`${monthLabel(r.month)}: ${r.newClients} new, ${r.churned} churned, ${r.active} active`}>
              <div className="ag-month-bars">
                <span className="ag-bar-new" style={{ height: `${(r.newClients / peak) * 100}%` }} />
                <span className="ag-bar-churn" style={{ height: `${(r.churned / peak) * 100}%` }} />
              </div>
              <span className="ag-month-label">{monthLabel(r.month)}</span>
            </div>
          ))}
        </div>
        <p className="mc-legend"><span><i style={{ background: "var(--good)" }} />New</span><span><i style={{ background: "var(--bad)" }} />Churned</span></p>
        {m.overdue.length > 0 && (
          <p className="note ag-overdue"><Icon name="alert" size={14} /> {m.overdue.length} active client{m.overdue.length > 1 ? "s have" : " has"} an end date in the past ({m.overdue.slice(0, 3).map((o) => o.name).join(", ")}): mark them Ended, or update the end date, so churn is counted correctly.</p>
        )}
      </div>

      <div className="card ag-panel ag-advisor">
        <div className="ag-insights-head">
          <div>
            <h2>AI advisor</h2>
            <p className="note">Reads the numbers and your clients, then tells you what matters. Ask it anything about your agency.</p>
          </div>
        </div>
        <form className="ag-ask" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask a question, or leave empty for a full review" aria-label="Question for the advisor" />
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Thinking…" : question.trim() ? "Ask" : "Review my agency"}</button>
        </form>
        {!report && !busy && (
          <div className="ag-suggest">
            {SUGGESTIONS.map((s) => <button key={s} type="button" className="suggestion" onClick={() => { setQuestion(s); ask(s); }}>{s}</button>)}
          </div>
        )}
        {error && <p className="field-error" role="alert">{error}</p>}
        {busy && <p className="note">Reading {clients.length} clients and the numbers… about 20 seconds.</p>}
        {report && !busy && (
          <div className="ag-report">
            {report.answer && <div className="ag-answer"><b>Answer</b><p>{report.answer}</p></div>}
            <p className="ag-summary">{report.summary}</p>
            {report.highlights.length > 0 && (
              <div><b>What stands out</b><ul>{report.highlights.map((h) => <li key={h}>{h}</li>)}</ul></div>
            )}
            {report.risks.length > 0 && (
              <div><b>Clients to look at</b>
                <ul className="ag-risks">{report.risks.map((r) => <li key={r.client + r.reason}><span className="ag-risk-name">{r.client}</span> {r.reason} <span className="ag-risk-action">→ {r.action}</span></li>)}</ul>
              </div>
            )}
            {report.actions.length > 0 && (
              <div><b>Next steps</b><ol>{report.actions.map((a) => <li key={a}>{a}</li>)}</ol></div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function Metric({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "good" | "bad" }) {
  return (
    <div className={`ag-metric${tone ? ` ag-metric-${tone}` : ""}`}>
      <span className="ag-metric-label">{label}</span>
      <span className="ag-metric-value">{value}</span>
      <span className="note ag-metric-sub">{sub}</span>
    </div>
  );
}
