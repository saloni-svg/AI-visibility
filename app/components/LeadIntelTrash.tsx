"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { money } from "@/lib/lead-orders-shared";
import type { TrashClient, TrashOrder } from "@/lib/trash";
import { purgeClientAction, purgeOrderAction, restoreClientAction, restoreOrderAction } from "../(dashboard)/agency/leads/actions";

const day = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
type R = { ok: true } | { error: string };
const safe = async (f: () => Promise<R>): Promise<R> => { try { return await f(); } catch { return { error: "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and try again." }; } };

export default function LeadIntelTrash({ clients, orders, names, canPurge, canRestoreClients }: { clients: TrashClient[]; orders: TrashOrder[]; names: Record<string, string>; canPurge: boolean; canRestoreClients: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function run(id: string, f: () => Promise<R>, ok: string) {
    setBusy(id); setMsg(null);
    const r = await safe(f);
    setBusy("");
    setMsg("error" in r ? { ok: false, text: r.error } : { ok: true, text: ok });
    if (!("error" in r)) router.refresh();
  }
  const by = (id: string | null) => (id && names[id]) || "Someone";

  return (
    <>
      {msg && <p className={msg.ok ? "li-ok" : "field-error"} role="status">{msg.text}</p>}

      <section className="card li-trash">
        <div className="li-sec-head"><div><h2>Clients</h2><p className="note">Putting a client back brings back its leads, orders and lead source connections.</p></div></div>
        {clients.length ? (
          <div className="ag-table-wrap">
            <table className="ag-table li-table">
              <thead><tr><th>Client</th><th className="li-right">Leads</th><th className="li-right">Orders</th><th>Removed</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {clients.map((c) => (
                  <tr key={c.id}>
                    <td><b>{c.name}</b>{c.website && <span className="note"> · {c.website}</span>}</td>
                    <td className="li-right">{c.leads}</td>
                    <td className="li-right">{c.orders}</td>
                    <td>{day(c.removed_at)} · {by(c.removed_by)}</td>
                    <td className="li-right">
                      <span className="li-trash-acts">
                        {canRestoreClients && <button type="button" className="btn-secondary btn-small" disabled={!!busy} onClick={() => run(c.id, () => restoreClientAction(c.id, c.name), `${c.name} is back in Lead intelligence.`)}>Put back</button>}
                        {canPurge && <button type="button" className="btn-secondary btn-small tt-remove" disabled={!!busy} onClick={() => {
                          if (!confirm(`Delete ${c.name} for good?\n\nIts ${c.leads} lead${c.leads === 1 ? "" : "s"}, ${c.orders} order${c.orders === 1 ? "" : "s"} and lead source connections in Lead intelligence are deleted. This can't be undone. The client stays in the Agency dashboard.`)) return;
                          run(c.id, () => purgeClientAction(c.id, c.name), `${c.name} deleted for good.`);
                        }}>{busy === c.id ? "…" : "Delete for good"}</button>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="note li-pad">No clients in Trash.</p>}
      </section>

      <section className="card li-trash">
        <div className="li-sec-head"><div><h2>Orders</h2><p className="note">Putting an order back counts it in the client&apos;s sales again.</p></div></div>
        {orders.length ? (
          <div className="ag-table-wrap">
            <table className="ag-table li-table">
              <thead><tr><th>Order</th><th>Client</th><th>Customer</th><th>Ordered</th><th className="li-right">Total</th><th>Removed</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td>{o.order_number ?? "–"}</td>
                    <td>{o.client}</td>
                    <td>{o.name || o.email || "–"}</td>
                    <td>{new Date(o.ordered_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</td>
                    <td className="li-right">{money(o.total, o.currency)}</td>
                    <td>{day(o.removed_at)} · {by(o.removed_by)}</td>
                    <td className="li-right">
                      <span className="li-trash-acts">
                        <button type="button" className="btn-secondary btn-small" disabled={!!busy} onClick={() => run(o.id, () => restoreOrderAction(o.id), `Order ${o.order_number ?? ""} is back.`)}>Put back</button>
                        {canPurge && <button type="button" className="btn-secondary btn-small tt-remove" disabled={!!busy} onClick={() => {
                          if (!confirm(`Delete order ${o.order_number ?? ""} for good? This can't be undone.`)) return;
                          run(o.id, () => purgeOrderAction(o.id), `Order ${o.order_number ?? ""} deleted for good.`);
                        }}>{busy === o.id ? "…" : "Delete for good"}</button>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="note li-pad">No orders in Trash.</p>}
      </section>
    </>
  );
}
