"use server";

import { revalidatePath } from "next/cache";
import { logAction } from "@/lib/activity";
import { connectCallrail, disconnectCallrail, readSourceNow, setConnection } from "@/lib/lead-intel";
import { adsAccountOptions, gbpOptions, type SourceKey } from "@/lib/lead-connectors";
import { agencyGbpInfo, disconnectAgencyGbp } from "@/lib/gbp-agency";
import { appUrl, emailReady, escapeHtml, sendEmail } from "@/lib/email";
import { adSpend, addLiClient, addManualLead, getLiClient, ingestLead, pollLeads, removeLiClient, removeLiLead, syncNow, updateLiClient, updateLiLead } from "@/lib/lead-intel";
import type { LiQuality, LiStatus } from "@/lib/lead-intel-shared";
import { connectLeadSourceWithId, leadOptions } from "@/lib/lead-sources";
import { currentProfile } from "@/lib/users";
import { connectStore, NeedsApproval, normalShop, type StoreInput, type StoreResult } from "@/lib/store-connect";
import { randomBytes } from "node:crypto";
import { purgeClient, purgeOrder, restoreClient, restoreOrder, trashOrder } from "@/lib/trash";
import { importOrders, recentOrders, type ImportOrder } from "@/lib/lead-orders";
import { authorizeUrl } from "@/lib/shopify-oauth";
import { addClientLogin, removeClientLogin, resetClientPassword } from "@/lib/client-logins";

type Result<T = object> = ({ ok: true } & T) | { error: string };

// Client logins (Client dashboard) may only read their leads and spend, and mark a lead's quality
// and stage; every other action here is refused for them.
const CLIENT_OK = new Set(["leadUpdates", "leadSpend", "updateClientLead"]);
async function me(action?: string, detail?: unknown) {
  const profile = await currentProfile();
  if (!profile) throw new Error("Your session ended. Log in again.");
  if (profile.role === "client" && !CLIENT_OK.has(action ?? "")) throw new Error("Not available.");
  if (action) await logAction({ id: profile.id, email: profile.email }, action, detail);
  return profile;
}
const fail = (e: unknown) => ({ error: (e as Error).message || "Something went wrong." });

export async function addLeadClient(clientId: string, services: string[]): Promise<Result<{ id: string }>> {
  try {
    const id = await addLiClient(await me("addLeadClient", { clientId }), clientId, services);
    revalidatePath("/agency/leads");
    return { ok: true, id };
  } catch (e) { return fail(e); }
}

export async function saveLeadClient(id: string, patch: { services?: string[]; crm_account?: string | null }): Promise<Result> {
  try {
    await updateLiClient(await me("updateLeadClient", { id, ...patch }), id, patch);
    revalidatePath("/agency/leads");
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function removeLeadClient(id: string, name: string): Promise<Result> {
  try {
    await removeLiClient(await me("removeLeadClient", { name }), id);
    revalidatePath("/agency/leads");
    return { ok: true };
  } catch (e) { return fail(e); }
}

// Polled by the open page every few seconds (not logged).
export async function leadUpdates(id: string, since: string) {
  try { return { ok: true as const, ...(await pollLeads(await me("leadUpdates"), id, since)) }; } catch (e) { return fail(e); }
}

export async function orderUpdates(id: string) {
  try { return { ok: true as const, orders: await recentOrders(await me("orderUpdates"), id) }; } catch (e) { return fail(e); }
}

export async function importOrdersAction(id: string, rows: ImportOrder[]): Promise<Result<{ added: number; skipped: number; won: number }>> {
  try {
    const r = await importOrders(await me("importOrders", { id, orders: Array.isArray(rows) ? rows.length : 0 }), id, rows);
    revalidatePath(`/agency/leads/${id}`); revalidatePath(`/agency/leads/${id}/sources`);
    return { ok: true, ...r };
  } catch (e) { return fail(e); }
}

// Trash (lib/trash.ts): orders and clients wait there; only owners and admins delete for good.
export async function trashOrderAction(orderId: string): Promise<Result> {
  try { const li = await trashOrder(await me("trashOrder", { orderId }), orderId); revalidatePath(`/agency/leads/${li}`); revalidatePath("/agency/leads/trash"); return { ok: true }; } catch (e) { return fail(e); }
}
export async function restoreOrderAction(orderId: string): Promise<Result> {
  try { const li = await restoreOrder(await me("restoreOrder", { orderId }), orderId); revalidatePath(`/agency/leads/${li}`); revalidatePath("/agency/leads/trash"); return { ok: true }; } catch (e) { return fail(e); }
}
export async function purgeOrderAction(orderId: string): Promise<Result> {
  try { await purgeOrder(await me("deleteOrderForGood", { orderId }), orderId); revalidatePath("/agency/leads/trash"); return { ok: true }; } catch (e) { return fail(e); }
}
export async function restoreClientAction(id: string, name: string): Promise<Result> {
  try { await restoreClient(await me("restoreLeadClient", { id, name }), id); revalidatePath("/agency/leads"); revalidatePath("/agency/leads/trash"); return { ok: true }; } catch (e) { return fail(e); }
}
export async function purgeClientAction(id: string, name: string): Promise<Result> {
  try { await purgeClient(await me("deleteLeadClientForGood", { id, name }), id); revalidatePath("/agency/leads/trash"); return { ok: true }; } catch (e) { return fail(e); }
}

export async function syncLeadsNow(id: string): Promise<Result> {
  try { await syncNow(await me("syncLeadSource", { id }), id); return { ok: true }; } catch (e) { return fail(e); }
}

export async function changeLiLead(leadId: string, patch: { status?: LiStatus; owner?: string | null; contacted?: boolean; value?: number | null; quality?: LiQuality | null }): Promise<Result> {
  try { await updateLiLead(await me("updateClientLead", { leadId, ...patch }), leadId, patch); return { ok: true }; } catch (e) { return fail(e); }
}

export async function deleteLiLead(leadId: string): Promise<Result> {
  try { await removeLiLead(await me("removeClientLead", { leadId }), leadId); return { ok: true }; } catch (e) { return fail(e); }
}

export async function addLiLead(id: string, raw: { name?: string; email?: string; phone?: string; channel?: string; message?: string; received_at?: string; owner?: string | null; value?: number | null }): Promise<Result> {
  try { await addManualLead(await me("addClientLead", { id, name: raw.name }), id, raw); return { ok: true }; } catch (e) { return fail(e); }
}

// A made-up lead through the client's own lead address, to check it all works.
export async function sendTestLead(id: string): Promise<Result> {
  try {
    const c = await getLiClient(await me("sendTestLead", { id }), id);
    const r = await ingestLead(c.key, { name: "Test lead (RyzeIQ)", email: "test@example.com", phone: "+1 555 0100", source: "Website", message: "This is a test lead sent from Lead sources. You can remove it." });
    if (r.status >= 300) throw new Error(r.message);
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function leadSpend(id: string, from: string, to: string) {
  try {
    const c = await getLiClient(await me("leadSpend"), id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error("Bad dates.");
    return { ok: true as const, ...(await adSpend(c, from, to)) };
  } catch (e) { return fail(e); }
}

// Connect a GoHighLevel sub-account or monday.com account from the client's Lead sources tab. A
// GoHighLevel sub-account is chosen for the client straight away; for monday.com, the list of
// boards comes back so the board or workspace can be picked.
export async function connectCrmAccount(id: string, input: { provider: "ghl" | "monday"; token: string; locationId?: string; name?: string }): Promise<Result<{ options: { id: string; name: string }[]; selected: string | null; name: string }>> {
  try {
    const profile = await me("connectLeadSource", { provider: input.provider, location: input.locationId ?? null });
    if (profile.role !== "owner" && profile.role !== "admin") throw new Error("Only owners and admins can connect accounts.");
    const conn = await connectLeadSourceWithId(profile.id, input);
    const { list } = await leadOptions();
    let selected: string | null = null;
    if (input.provider === "ghl") {
      selected = `ghl:${conn.id}`;
      await updateLiClient(profile, id, { crm_account: selected });
    }
    revalidatePath("/monthly-reports");
    return { ok: true, options: list, selected, name: conn.name };
  } catch (e) { return fail(e); }
}

// ---- Connected accounts ----
const managerOnly = (p: { role: string }) => { if (p.role !== "owner" && p.role !== "admin") throw new Error("Only owners and admins can connect accounts."); };

export async function adsAccountList(): Promise<Result<{ list: { id: string; name: string }[] }>> {
  try { managerOnly(await me()); return { ok: true, list: (await adsAccountOptions()).map(({ id, name }) => ({ id, name })) }; } catch (e) { return fail(e); }
}

export async function gbpLocationList(): Promise<Result<{ list: { id: string; name: string }[]; errors: string[] }>> {
  try { managerOnly(await me()); const r = await gbpOptions(); return { ok: true, list: r.list.map(({ id, name }) => ({ id, name })), errors: r.errors }; } catch (e) { return fail(e); }
}

// A Google account connected only for Lead intelligence's Business Profile listings. Accounts that
// Monthly reports also uses are disconnected there.
export async function disconnectLeadGbp(loginId: string): Promise<Result> {
  try {
    managerOnly(await me());
    const l = (await agencyGbpInfo("all")).find((x) => x.id === loginId);
    if (!l) return { ok: true };
    if (!l.forLeads) throw new Error("Monthly reports also uses this Google account. Disconnect it in Monthly reports › GMB.");
    await disconnectAgencyGbp(loginId);
    revalidatePath("/agency/leads", "layout");
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function saveConnection(id: string, patch: { ads_account?: string | null; gbp_location?: string | null; name?: string | null }): Promise<Result<{ warn: string | null }>> {
  try {
    const profile = await me("connectLeadAccount", { id, ...patch });
    await setConnection(profile, id, patch);
    const source = patch.ads_account ? "ads" : patch.gbp_location ? "gbp" : null;
    const warn = source ? await readSourceNow(profile, id, source).then(() => null, (e: Error) => e.message) : null;
    revalidatePath(`/agency/leads/${id}/sources`);
    return { ok: true, warn };
  } catch (e) { return fail(e); }
}

export async function connectCallrailAction(id: string, key: string, company?: string): Promise<Result<{ companies?: { id: string; name: string }[]; connected?: string; webhook?: boolean }>> {
  try {
    const profile = await me("connectCallrail", { id, company: company ?? null });
    const r = await connectCallrail(profile, id, key, company);
    if (r.connected) await readSourceNow(profile, id, "callrail").catch(() => {});
    revalidatePath(`/agency/leads/${id}/sources`);
    return { ok: true, ...r };
  } catch (e) { return fail(e); }
}

// Online store: creates the order webhooks in Shopify / WooCommerce and reads recent orders.
// The keys are used once and never saved (nor logged).
// Shopify stores the agency only collaborates on: the store approves the app in Shopify first
// (the answer has "approve": the address to send the browser to).
export async function connectStoreAction(id: string, input: StoreInput): Promise<Result<StoreResult | { approve: string }>> {
  try {
    const profile = await me("connectStore", { id, platform: input.platform, store: input.platform === "shopify" ? input.shop : input.site });
    try {
      const r = await connectStore(profile, id, input);
      revalidatePath(`/agency/leads/${id}/sources`);
      revalidatePath(`/agency/leads/${id}`);
      return { ok: true, ...r };
    } catch (e) {
      if (!(e instanceof NeedsApproval) || input.platform !== "shopify" || !input.clientId || !input.clientSecret) throw e;
      const p = { clientId: input.clientId.trim(), secret: input.clientSecret.trim(), shop: normalShop(input.shop), li: id, state: randomBytes(16).toString("hex"), at: Date.now() };
      return { ok: true, approve: authorizeUrl(p) };
    }
  } catch (e) { return fail(e); }
}

export async function disconnectCallrailAction(id: string): Promise<Result> {
  try { await disconnectCallrail(await me("disconnectCallrail", { id }), id); revalidatePath(`/agency/leads/${id}/sources`); return { ok: true }; } catch (e) { return fail(e); }
}

export async function readSource(id: string, source: SourceKey): Promise<Result> {
  try { await readSourceNow(await me(), id, source); return { ok: true }; } catch (e) { return fail(e); }
}

// Emails the website snippet and how to add it, e.g. to the client's web developer.
export async function emailSnippet(id: string, to: string): Promise<Result> {
  try {
    const profile = await me("emailSnippet", { id, to });
    const email = to.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
    if (!emailReady()) throw new Error("Email sending isn't set up in RyzeIQ. Use “Open in my email” instead.");
    const c = await getLiClient(profile, id);
    const snippet = `<script src="${appUrl()}/t.js" data-c="${c.key}" async></script>`;
    const from = profile.full_name?.trim() || profile.email;
    const steps = [
      `Please add this one line to every page of ${c.website ?? "the website"}, just before </head>:`,
      snippet,
      "WordPress: install the free “WPCode” plugin → Code Snippets → Header & Footer → paste it in Header → Save.",
      "Wix / Squarespace / Webflow / Shopify: Settings → Custom code (or Code injection) → Header → paste → Save / Publish.",
      "It doesn't change how the site looks. It sends the site's form enquiries to our lead dashboard, with where the visitor came from. Password and card fields are never sent.",
    ];
    const r = await sendEmail({
      to: email, replyTo: profile.email,
      subject: `Website code to add for ${c.name}`,
      text: `Hi,\n\n${steps.join("\n\n")}\n\nThank you,\n${from}`,
      html: `<p>Hi,</p><p>${escapeHtml(steps[0])}</p><pre style="background:#f3f1ec;padding:12px;border-radius:8px;white-space:pre-wrap">${escapeHtml(snippet)}</pre>${steps.slice(2).map((x) => `<p>${escapeHtml(x)}</p>`).join("")}<p>Thank you,<br>${escapeHtml(from)}</p>`,
    });
    if (!r.sent) throw new Error(r.error ?? "The email couldn't be sent.");
    return { ok: true };
  } catch (e) { return fail(e); }
}

// ---- Client access (Client dashboard logins) ----
export async function addClientAccess(id: string, input: { email: string; name?: string }): Promise<Result<{ email: string; password: string }>> {
  try {
    const r = await addClientLogin(await me("addClientLogin", { id, email: input.email }), id, input);
    revalidatePath(`/agency/leads/${id}/access`);
    return { ok: true, email: r.email, password: r.password };
  } catch (e) { return fail(e); }
}

export async function resetClientAccess(loginId: string): Promise<Result<{ email: string; password: string }>> {
  try {
    const r = await resetClientPassword(await me("resetClientLogin", { loginId }), loginId);
    return { ok: true, ...r };
  } catch (e) { return fail(e); }
}

export async function removeClientAccess(id: string, loginId: string): Promise<Result> {
  try {
    await removeClientLogin(await me("removeClientLogin", { loginId }), loginId);
    revalidatePath(`/agency/leads/${id}/access`);
    return { ok: true };
  } catch (e) { return fail(e); }
}
