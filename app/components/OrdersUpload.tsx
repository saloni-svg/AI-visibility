"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { importOrdersAction } from "../(dashboard)/agency/leads/actions";
import type { ImportOrder } from "@/lib/lead-orders";

type Msg = (m: { ok: boolean; text: string } | null) => void;

// Plain CSV → rows of cells (quotes, commas and line breaks inside quotes).
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

// A store's order export → one entry per order. Shopify writes one line per item; only the first
// line of an order has its totals.
export function ordersFromCsv(text: string): ImportOrder[] {
  const [head, ...lines] = parseCsv(text.replace(/^\uFEFF/, ""));
  if (!head) return [];
  const idx = new Map(head.map((h, i) => [h.trim().toLowerCase(), i]));
  const col = (...names: string[]) => { for (const n of names) { const i = idx.get(n); if (i != null) return i; } return -1; };
  const shopify = idx.has("lineitem name") && idx.has("financial status");
  const c = {
    id: col("id", "order id"), number: col("name", "order number", "order #", "order no", "order"),
    email: col("email", "billing email", "customer email"), total: col("total", "order total", "total sales", "net sales", "amount"),
    created: col("created at", "order date", "date created", "date", "paid at"), status: col("financial status", "order status", "status"),
    cancelled: col("cancelled at"), refunded: col("refunded amount"), currency: col("currency"),
    name: col("billing name", "shipping name", "customer name", "customer", "name (billing)"), phone: col("phone", "billing phone", "shipping phone", "phone (billing)"),
    item: col("lineitem name", "product(s)", "products", "items"), qty: col("lineitem quantity"), source: col("source"),
  };
  if (c.total < 0 || c.created < 0 || (c.id < 0 && c.number < 0)) return [];
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
  const orders = new Map<string, ImportOrder & { list: string[] }>();
  for (const r of lines) {
    const key = shopify ? get(r, c.number) || get(r, c.id) : get(r, c.id) || get(r, c.number);
    if (!key) continue;
    const item = get(r, c.item), qty = Number(get(r, c.qty)) || 1;
    const itemText = item ? `${item}${qty > 1 ? ` ×${qty}` : ""}` : "";
    const have = orders.get(key);
    if (have) { if (itemText && have.list.length < 20) have.list.push(itemText); if (!have.id && get(r, c.id)) have.id = get(r, c.id); continue; }
    orders.set(key, {
      platform: shopify && get(r, c.id) ? "shopify" : "other", id: get(r, c.id) || key, number: get(r, c.number) || undefined,
      email: get(r, c.email) || undefined, name: get(r, c.name) || undefined, phone: get(r, c.phone) || undefined,
      total: Number(get(r, c.total).replace(/[^\d.-]/g, "")) || 0, currency: get(r, c.currency) || undefined,
      status: get(r, c.status) || undefined, cancelled: !!get(r, c.cancelled), refunded: Number(get(r, c.refunded)) || 0,
      created: get(r, c.created), source: get(r, c.source) || undefined, list: itemText ? [itemText] : [],
    });
  }
  return [...orders.values()].map(({ list, ...o }) => ({ ...o, items: list.join(", ") || undefined }));
}

// Sources › Online store: read in older orders from the store's export file.
export default function OrdersUpload({ clientId, onMsg }: { clientId: string; onMsg: Msg }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  async function upload(file: File) {
    onMsg(null);
    if (file.size > 60 * 1024 * 1024) { onMsg({ ok: false, text: "That file is too big (over 60 MB). Export a shorter date range." }); return; }
    const orders = ordersFromCsv(await file.text());
    if (!orders.length) { onMsg({ ok: false, text: "Couldn't find orders in that file. Use the CSV file from Shopify: Orders → Export → Plain CSV file." }); return; }
    let added = 0, skipped = 0, won = 0;
    for (let i = 0; i < orders.length; i += 400) {
      setBusy(`Reading orders… ${Math.min(i + 400, orders.length)} of ${orders.length}`);
      const r = await importOrdersAction(clientId, orders.slice(i, i + 400)).catch(() => ({ error: "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and try again." }));
      if ("error" in r) { setBusy(""); onMsg({ ok: false, text: `${added ? `${added} orders read in, then: ` : ""}${r.error}` }); return; }
      added += r.added; skipped += r.skipped; won += r.won;
    }
    setBusy(""); setOpen(false);
    onMsg({ ok: true, text: `${added} past order${added === 1 ? "" : "s"} read in${skipped ? ` (${skipped} already in RyzeIQ, left as they were)` : ""}.${won ? ` ${won} lead${won === 1 ? "" : "s"} marked won.` : ""} They're in Orders on the Overview.` });
    router.refresh();
  }
  if (!open) return <p className="li-small"><button type="button" className="li-darklink" onClick={() => setOpen(true)}>⬆ Upload past orders (from before the store was connected)</button></p>;
  return (
    <div className="li-connect-form">
      <p className="note">
        In Shopify: <b>Orders → Export</b> → choose <b>All orders</b> (or a date range) and <b>Plain CSV file</b> → <b>Export orders</b>. Shopify downloads the file, or emails it if there are many orders. Upload it here.
        Orders already in RyzeIQ aren&apos;t added twice. The export file doesn&apos;t say where buyers came from, so past orders show as source unknown; buyers who were leads are still matched.
      </p>
      <div className="li-connect">
        <label className={`li-upload-btn${busy ? " is-busy" : ""}`}>
          {!busy && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 16V4M6 10l6-6 6 6M4 20h16" /></svg>}
          {busy || "Choose CSV file"}
          <input type="file" accept=".csv,text/csv" hidden disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f); }} />
        </label>
        {!busy && <button type="button" className="btn-secondary btn-small" onClick={() => setOpen(false)}>Cancel</button>}
      </div>
    </div>
  );
}
