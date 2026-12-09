"use server";

import { revalidatePath } from "next/cache";
import { logAction } from "@/lib/activity";
import { adSpend, addLiClient, addManualLead, getLiClient, ingestLead, pollLeads, removeLiClient, removeLiLead, syncNow, updateLiClient, updateLiLead } from "@/lib/lead-intel";
import type { LiStatus } from "@/lib/lead-intel-shared";
import { connectLeadSourceWithId, leadOptions } from "@/lib/lead-sources";
import { currentProfile } from "@/lib/users";

type Result<T = object> = ({ ok: true } & T) | { error: string };

async function me(action?: string, detail?: unknown) {
  const profile = await currentProfile();
  if (!profile) throw new Error("Your session ended. Log in again.");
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
  try { return { ok: true as const, ...(await pollLeads(await me(), id, since)) }; } catch (e) { return fail(e); }
}

export async function syncLeadsNow(id: string): Promise<Result> {
  try { await syncNow(await me("syncLeadSource", { id }), id); return { ok: true }; } catch (e) { return fail(e); }
}

export async function changeLiLead(leadId: string, patch: { status?: LiStatus; owner?: string | null; contacted?: boolean; value?: number | null }): Promise<Result> {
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
    const c = await getLiClient(await me(), id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error("Bad dates.");
    return { ok: true as const, ...(await adSpend(c.client_id, from, to)) };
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
