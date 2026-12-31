import { db } from "./supabase";
import type { Profile } from "./users";
import { canManageLi, getLiClient } from "./lead-intel";

// Lead intelligence › Trash: removed clients and orders wait here (migration 0046). Putting back
// restores everything; only owners and admins delete for good.

export const TRASH_SETUP = "Run supabase/migrations/0046_trash.sql in the Supabase SQL editor first, then try again.";
const owner = (me: Profile) => me.role === "owner" || me.role === "admin";

// Whether migration 0046 has run (checked once per server instance, until it has).
let ready = false;
export async function trashReady(): Promise<boolean> {
  if (ready) return true;
  const { error } = await db().from("li_orders").select("removed_at").limit(1);
  ready = !error;
  return ready;
}

export type TrashClient = { id: string; name: string; website: string | null; removed_at: string; removed_by: string | null; leads: number; orders: number };
export type TrashOrder = { id: string; li_client: string; client: string; order_number: string | null; name: string | null; email: string | null; total: number; currency: string | null; status: string; ordered_at: string; removed_at: string; removed_by: string | null };

// ---- Orders ----
async function orderClient(me: Profile, orderId: string) {
  const { data, error } = await db().from("li_orders").select("id, li_client").eq("id", orderId).maybeSingle();
  if (error || !data) throw new Error("That order isn't there any more.");
  await getLiClient(me, data.li_client as string, false, true); // can this person see the client?
  return data.li_client as string;
}

export async function trashOrder(me: Profile, orderId: string) {
  if (me.role === "client") throw new Error("Not available.");
  if (!(await trashReady())) throw new Error(TRASH_SETUP);
  const li = await orderClient(me, orderId);
  const { error } = await db().from("li_orders").update({ removed_at: new Date().toISOString(), removed_by: me.id }).eq("id", orderId);
  if (error) throw new Error(error.message);
  return li;
}

export async function restoreOrder(me: Profile, orderId: string) {
  if (me.role === "client") throw new Error("Not available.");
  const li = await orderClient(me, orderId);
  const { error } = await db().from("li_orders").update({ removed_at: null, removed_by: null }).eq("id", orderId);
  if (error) throw new Error(error.message);
  return li;
}

export async function purgeOrder(me: Profile, orderId: string) {
  if (!owner(me)) throw new Error("Only owners and admins can delete for good.");
  const { error } = await db().from("li_orders").delete().eq("id", orderId).not("removed_at", "is", null);
  if (error) throw new Error(error.message);
}

// ---- Clients ----
export async function trashClient(me: Profile, id: string) {
  if (!canManageLi(me)) throw new Error("Only owners and admins can remove clients from Lead intelligence.");
  if (!(await trashReady())) throw new Error(TRASH_SETUP);
  const { error } = await db().from("li_clients").update({ removed_at: new Date().toISOString(), removed_by: me.id }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function restoreClient(me: Profile, id: string) {
  if (!canManageLi(me)) throw new Error("Only owners and admins can put clients back.");
  const { error } = await db().from("li_clients").update({ removed_at: null, removed_by: null }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function purgeClient(me: Profile, id: string) {
  if (!owner(me)) throw new Error("Only owners and admins can delete for good.");
  const { error } = await db().from("li_clients").delete().eq("id", id).not("removed_at", "is", null);
  if (error) throw new Error(error.message);
}

// Everything in Trash this person can see: removed clients (owners and admins) and removed orders
// of the clients they work on.
export async function listTrash(me: Profile): Promise<{ ready: boolean; clients: TrashClient[]; orders: TrashOrder[] }> {
  if (me.role === "client" || !(await trashReady())) return { ready: false, clients: [], orders: [] };
  const { data: cs } = await db().from("li_clients").select("id, client_id, removed_at, removed_by, agency_clients(name, website, team)");
  type C = { id: string; client_id: string; removed_at: string | null; removed_by: string | null; agency_clients: { name: string; website: string | null; team: string[] | null } | null };
  const all = (cs ?? []) as unknown as C[];
  const visible = all.filter((c) => canManageLi(me) || (c.agency_clients?.team ?? []).includes(me.id) || (me.client_ids ?? []).includes(c.client_id));
  const names = new Map(all.map((c) => [c.id, c.agency_clients?.name ?? "Removed client"]));
  const removed = canManageLi(me) ? visible.filter((c) => c.removed_at) : [];
  const counts = async (table: "li_leads" | "li_orders", id: string) => (await db().from(table).select("id", { count: "exact", head: true }).eq("li_client", id)).count ?? 0;
  const clients = await Promise.all(removed.map(async (c) => ({
    id: c.id, name: c.agency_clients?.name ?? "Removed client", website: c.agency_clients?.website ?? null, removed_at: c.removed_at!, removed_by: c.removed_by,
    leads: await counts("li_leads", c.id), orders: await counts("li_orders", c.id),
  })));
  const ids = visible.filter((c) => !c.removed_at).map((c) => c.id);
  const { data: os } = ids.length ? await db().from("li_orders").select("id, li_client, order_number, name, email, total, currency, status, ordered_at, removed_at, removed_by")
    .in("li_client", ids).not("removed_at", "is", null).order("removed_at", { ascending: false }).limit(500) : { data: [] };
  const orders = ((os ?? []) as Omit<TrashOrder, "client">[]).map((o) => ({ ...o, total: Number(o.total || 0), client: names.get(o.li_client) ?? "" }));
  return { ready: true, clients: clients.sort((a, b) => b.removed_at.localeCompare(a.removed_at)), orders };
}

// How many things are in Trash, for the link on the Lead intelligence page.
export async function trashCount(me: Profile): Promise<number> {
  if (me.role === "client" || !(await trashReady())) return 0;
  const t = await listTrash(me).catch(() => null);
  return t ? t.clients.length + t.orders.length : 0;
}
