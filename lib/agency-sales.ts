import { db } from "./supabase";
import type { Profile } from "./users";
import { LEAD_STAGE, type Lead, type LeadInput, type LeadStage } from "./agency-shared";

// Agency › Sales overview. Owners and admins see and manage every lead. Everyone else adds leads and
// sees and updates the leads they handle (or added). Moving a lead to a stage saves the date it got
// there, which is what the sales numbers count.

const isManager = (me: Pick<Profile, "role">) => me.role === "owner" || me.role === "admin";
const canTouch = (me: Profile, l: Pick<Lead, "owner" | "created_by">) => isManager(me) || l.owner === me.id || l.created_by === me.id;

const SETUP = "Run supabase/migrations/0023_agency_sales.sql in the Supabase SQL editor to use Sales overview.";
const dbError = (m: string) => (/agency_leads|does not exist|schema cache/.test(m) ? SETUP : m);

// The currency the sales numbers are shown in (SALES_CURRENCY in .env, default INR).
export const salesCurrency = () => (process.env.SALES_CURRENCY || "INR").trim().toUpperCase();

export async function listLeads(me: Profile): Promise<{ leads: Lead[]; ready: boolean }> {
  const { data, error } = await db().from("agency_leads").select("*").order("received_on", { ascending: false }).order("created_at", { ascending: false });
  if (error) return { leads: [], ready: false }; // migration 0023 not run yet
  const leads = ((data ?? []) as Lead[]).map((l) => ({ ...l, value: l.value == null ? null : Number(l.value) }));
  return { leads: isManager(me) ? leads : leads.filter((l) => canTouch(me, l)), ready: true };
}

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export function cleanLead(raw: Partial<LeadInput>, me: Profile): LeadInput {
  const name = text(raw.name, 160);
  if (!name) throw new Error("Enter the lead's company or name.");
  const email = text(raw.contact_email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("The contact email doesn't look right.");
  const value = raw.value == null || (raw.value as unknown) === "" ? null : Number(raw.value);
  if (value != null && (!Number.isFinite(value) || value < 0)) throw new Error("The deal value should be a number.");
  const owner = typeof raw.owner === "string" && /^[0-9a-f-]{36}$/i.test(raw.owner) ? raw.owner : null;
  return {
    name, contact_name: text(raw.contact_name, 120), contact_email: email, contact_phone: text(raw.contact_phone, 40),
    source: text(raw.source, 60),
    services: [...new Set((raw.services ?? []).filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim().slice(0, 60)))].slice(0, 20),
    // Only owners and admins give a lead to someone else; others' leads are their own.
    owner: isManager(me) ? owner : me.id,
    value: value == null ? null : Math.round(value * 100) / 100,
    received_on: day(raw.received_on) ?? new Date().toISOString().slice(0, 10),
    expected_close: day(raw.expected_close),
    notes: text(raw.notes, 2000),
  };
}

async function getLead(me: Profile, id: string): Promise<Lead> {
  const { data, error } = await db().from("agency_leads").select("*").eq("id", id).single();
  if (error) throw new Error(dbError(error.message).startsWith("Run") ? SETUP : "Lead not found.");
  if (!canTouch(me, data as Lead)) throw new Error("You can only change leads you handle.");
  return data as Lead;
}

export async function createLead(me: Profile, input: LeadInput) {
  const { data, error } = await db().from("agency_leads").insert({ ...input, owner: input.owner ?? me.id, created_by: me.id }).select("*").single();
  if (error) throw new Error(dbError(error.message));
  return data as Lead;
}

export async function updateLead(me: Profile, id: string, input: LeadInput) {
  const current = await getLead(me, id);
  const patch = isManager(me) ? input : { ...input, owner: current.owner };
  const { data, error } = await db().from("agency_leads").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).select("*").single();
  if (error) throw new Error(dbError(error.message));
  return data as Lead;
}

// Moving to a stage stamps the date it got there (kept if it was there before). Won and lost clear
// each other; moving back to an open stage clears both.
export async function setLeadStage(me: Profile, id: string, stage: LeadStage, lostReason: string | null) {
  if (!(stage in LEAD_STAGE)) throw new Error("Unknown stage.");
  const l = await getLead(me, id);
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { stage, stage_at: now, updated_at: now };
  if (stage === "call_done" && !l.call_at) patch.call_at = now;
  if (stage === "proposal_sent" && !l.proposal_at) patch.proposal_at = now;
  if (stage === "won") { patch.won_at = l.won_at ?? now; patch.lost_at = null; patch.lost_reason = null; if (!l.proposal_at) patch.proposal_at = now; }
  if (stage === "lost") { patch.lost_at = l.lost_at ?? now; patch.won_at = null; patch.lost_reason = text(lostReason, 300); }
  if (stage !== "won" && stage !== "lost") { patch.won_at = null; patch.lost_at = null; patch.lost_reason = null; }
  const { error } = await db().from("agency_leads").update(patch).eq("id", id);
  if (error) throw new Error(dbError(error.message));
}

export async function removeLead(me: Profile, id: string) {
  if (!isManager(me)) throw new Error("Only owners and admins can remove leads.");
  await getLead(me, id);
  const { error } = await db().from("agency_leads").delete().eq("id", id);
  if (error) throw new Error(dbError(error.message));
}
