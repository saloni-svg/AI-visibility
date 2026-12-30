import type { Channel } from "./lead-intel-shared";

// Online store orders: types, labels and the month's sums. Safe for browser components.

export const ORDER_STATUS = { paid: "Paid", pending: "Pending", partly_refunded: "Partly refunded", refunded: "Refunded", cancelled: "Cancelled", failed: "Failed", test: "Test" } as const;
export type OrderStatus = keyof typeof ORDER_STATUS;
export const PLATFORM = { shopify: "Shopify", woocommerce: "WooCommerce", other: "Store" } as const;

export type LiOrder = {
  id: string; platform: keyof typeof PLATFORM; order_number: string | null; name: string | null; email: string | null;
  total: number; currency: string | null; status: OrderStatus; items: string | null;
  channel: Channel; source_label: string | null; campaign: string | null;
  lead_id: string | null; lead_since: string | null; ordered_at: string; details: Record<string, string>;
};

// Paid (or awaiting payment) orders count; cancelled, failed, refunded and test orders don't.
export const counts = (o: Pick<LiOrder, "status">) => o.status === "paid" || o.status === "pending" || o.status === "partly_refunded";

export function orderSummary(orders: LiOrder[], from: number) {
  const month = orders.filter((o) => Date.parse(o.ordered_at) >= from && counts(o));
  const revenue = month.reduce((s, o) => s + Number(o.total || 0), 0);
  const cur = new Map<string, number>();
  for (const o of month) if (o.currency) cur.set(o.currency, (cur.get(o.currency) ?? 0) + 1);
  const currency = [...cur.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? orders.find((o) => o.currency)?.currency ?? "USD";
  return { orders: month.length, revenue, average: month.length ? revenue / month.length : 0, fromLeads: new Set(month.filter((o) => o.lead_id).map((o) => o.lead_id)).size, currency };
}

export function money(n: number, currency: string | null) {
  try { return new Intl.NumberFormat("en", { style: "currency", currency: currency || "USD", maximumFractionDigits: n >= 1000 ? 0 : 2 }).format(n); }
  catch { return `${currency ?? ""} ${n.toFixed(2)}`.trim(); }
}
