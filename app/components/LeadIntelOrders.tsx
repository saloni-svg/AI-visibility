"use client";

import { useEffect, useMemo, useState } from "react";
import { CHANNELS } from "@/lib/lead-intel-shared";
import { ORDER_STATUS, counts, money, orderSummary, type LiOrder } from "@/lib/lead-orders-shared";

// Agency › Lead intelligence › Overview: the client's online store orders (Shopify, WooCommerce,
// other stores through Zapier). Shown once the first order has come in.
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

// bare: just the list (the Sales view has its own totals above).
// onRemove: moves an order to Trash (shown with a bin button on each row).
export default function LeadIntelOrders({ orders, title = "Orders", bare = false, onRemove }: { orders: LiOrder[]; title?: string; bare?: boolean; onRemove?: (o: LiOrder) => Promise<string | null> }) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [from, setFrom] = useState<number | null>(null);
  const [show, setShow] = useState(25);
  useEffect(() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); setFrom(+d); }, []);
  const real = useMemo(() => orders.filter((o) => o.status !== "test"), [orders]);
  const s = useMemo(() => orderSummary(real, from ?? 0), [real, from]);
  if (!real.length) return bare ? <section className="li-orders" id="li-orders"><div className="card"><p className="note li-pad" style={{ paddingTop: 18 }}>No orders in this period.</p></div></section> : null;

  return (
    <section className="li-orders" id="li-orders">
      <div className="li-sec-head">
        <div><h2>{title}</h2><p className="note">From the online store (Sources › Online store). A buyer who was already a lead is matched by email or phone and that lead is marked won.</p></div>
      </div>
      {!bare && <div className="li-kpis li-orders-kpis">
        <div className="card li-kpi"><span className="li-kpi-label">Orders this month</span><span className="li-kpi-value">{from == null ? "–" : s.orders}</span><span className="li-kpi-sub li-flat">Paid and pending</span></div>
        <div className="card li-kpi"><span className="li-kpi-label">Revenue this month</span><span className="li-kpi-value">{from == null ? "–" : money(s.revenue, s.currency)}</span><span className="li-kpi-sub li-flat">After refunds</span></div>
        <div className="card li-kpi"><span className="li-kpi-label">Average order</span><span className="li-kpi-value">{from == null || !s.orders ? "–" : money(s.average, s.currency)}</span><span className="li-kpi-sub li-flat">This month</span></div>
        <div className="card li-kpi"><span className="li-kpi-label">Leads who bought</span><span className="li-kpi-value">{from == null ? "–" : s.fromLeads}</span><span className="li-kpi-sub li-good">Matched by email or phone</span></div>
      </div>}
      {err && <p className="field-error" role="alert">{err}</p>}
      <div className="card">
        <div className="ag-table-wrap">
          <table className="ag-table li-table">
            <thead><tr><th>Order</th><th>Date</th><th>Customer</th><th>Items</th><th>Came from</th><th className="li-right">Total</th><th>Status</th>{onRemove && <th><span className="sr-only">Move to Trash</span></th>}</tr></thead>
            <tbody>
              {real.slice(0, show).map((o) => (
                <tr key={o.id}>
                  <td>{o.order_number ?? "–"}</td>
                  <td>{day(o.ordered_at)}</td>
                  <td>{o.name || o.email || "–"}{o.lead_since && <span className="li-lead-tag">Was a lead since {day(o.lead_since)}</span>}</td>
                  <td>{o.items ?? "–"}</td>
                  <td><span className="li-chip" title={[o.source_label, o.campaign].filter(Boolean).join(" · ")}><span className="li-sq" style={{ background: CHANNELS[o.channel]?.color ?? CHANNELS.other.color }} aria-hidden="true" /> {o.source_label && o.channel !== "other" ? CHANNELS[o.channel]?.label ?? o.source_label : o.source_label ?? "Unknown"}</span></td>
                  <td className="li-right">{money(Number(o.total || 0), o.currency)}</td>
                  <td className={`li-order-st${counts(o) ? "" : " is-off"}`}>{ORDER_STATUS[o.status] ?? o.status}</td>
                  {onRemove && (
                    <td className="li-right">
                      <button type="button" className="li-bin" title="Move to Trash" aria-label={`Move order ${o.order_number ?? ""} to Trash`} disabled={busy === o.id} onClick={async () => {
                        if (!confirm(`Move order ${o.order_number ?? ""} to Trash?\n\nIt's taken out of the sales numbers. You can put it back from Lead intelligence › Trash.`)) return;
                        setBusy(o.id); setErr("");
                        const e = await onRemove(o);
                        setBusy(""); if (e) setErr(e);
                      }}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" /></svg>
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {real.length > show && <div className="li-more"><button type="button" className="btn-secondary" onClick={() => setShow(show + 100)}>Show more ({real.length - show} left)</button></div>}
      </div>
    </section>
  );
}
