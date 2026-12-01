import { db } from "./supabase";
import type { Profile } from "./users";

// Agency dashboard: the agency's clients. Owners and admins add, edit and remove clients; team
// members assigned to a client can edit that client. Everyone signed in can see the list.

export * from "./agency-shared";
import { CLIENT_STATUS, HEALTH, OLD_HEALTH, type AgencyClient, type ClientInput, type Health, type TeamMember } from "./agency-shared";

export const canAddClients = (me: Profile) => me.role === "owner" || me.role === "admin";
export const canEditClient = (me: Profile, c: Pick<AgencyClient, "team">) => canAddClients(me) || c.team.includes(me.id);

export async function listClients(): Promise<{ clients: AgencyClient[]; ready: boolean }> {
  const { data, error } = await db().from("agency_clients").select("*").order("name");
  if (error) return { clients: [], ready: false }; // migration 0017 not run yet
  // Clients saved with the old options ("working", "happy") show as Healthy.
  const clients = ((data ?? []) as AgencyClient[]).map((c) => (c.health in HEALTH ? c : { ...c, health: OLD_HEALTH[c.health as string] ?? "healthy" }));
  return { clients, ready: true };
}

export async function teamMembers(): Promise<TeamMember[]> {
  const { data } = await db().from("profiles").select("id, email, full_name, role").order("email");
  return (data ?? []).map((p) => ({ id: p.id, email: p.email, role: p.role, name: p.full_name?.trim() || p.email.split("@")[0] }));
}

const text = (v: unknown, max = 300) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

// Checks and tidies what the form sent.
export function cleanInput(raw: Partial<ClientInput>, team: TeamMember[]): ClientInput {
  const name = text(raw.name, 120);
  if (!name) throw new Error("Enter the client's name.");
  const email = text(raw.contact_email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("The contact email doesn't look right.");
  const start = date(raw.start_date);
  const end = date(raw.end_date);
  if (start && end && end < start) throw new Error("The end date is before the start date.");
  const ids = new Set(team.map((t) => t.id));
  return {
    name,
    website: text(raw.website, 200)?.replace(/^https?:\/\//, "").replace(/\/$/, "") ?? null,
    contact_name: text(raw.contact_name, 120), contact_email: email, contact_phone: text(raw.contact_phone, 40), location: text(raw.location, 120),
    status: raw.status && raw.status in CLIENT_STATUS ? raw.status : "active",
    health: raw.health && raw.health in HEALTH ? raw.health : "healthy",
    services: [...new Set((raw.services ?? []).filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim().slice(0, 60)))].slice(0, 20),
    team: [...new Set((raw.team ?? []).filter((id) => ids.has(id)))],
    start_date: start, end_date: end,
    notes: text(raw.notes, 2000),
  };
}

// The new project status options need migration 0018; say so instead of the database's wording.
const dbError = (m: string) => (/health_check/.test(m)
  ? "Run supabase/migrations/0018_agency_project_status.sql in the Supabase SQL editor to use the new project status options."
  : m);

export async function getClient(id: string): Promise<AgencyClient> {
  const { data, error } = await db().from("agency_clients").select("*").eq("id", id).single();
  if (error) throw new Error("Client not found.");
  return data as AgencyClient;
}

export async function createClient(me: Profile, input: ClientInput) {
  if (!canAddClients(me)) throw new Error("Only owners and admins can add clients.");
  const { data, error } = await db().from("agency_clients").insert({ ...input, created_by: me.id }).select("*").single();
  if (error) throw new Error(dbError(error.message));
  return data as AgencyClient;
}

export async function updateClient(me: Profile, id: string, input: ClientInput) {
  const current = await getClient(id);
  if (!canEditClient(me, current)) throw new Error("You can only edit clients you're assigned to.");
  // Team members (not owners/admins) can't change who's on the team.
  const patch = canAddClients(me) ? input : { ...input, team: current.team };
  const { data, error } = await db().from("agency_clients").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).select("*").single();
  if (error) throw new Error(dbError(error.message));
  return data as AgencyClient;
}

export async function setClientHealth(me: Profile, id: string, health: Health) {
  if (!(health in HEALTH)) throw new Error("Unknown project status.");
  const current = await getClient(id);
  if (!canEditClient(me, current)) throw new Error("You can only update clients you're assigned to.");
  const { error } = await db().from("agency_clients").update({ health, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(dbError(error.message));
}

export async function deleteClient(me: Profile, id: string) {
  if (!canAddClients(me)) throw new Error("Only owners and admins can remove clients.");
  const { error } = await db().from("agency_clients").delete().eq("id", id);
  if (error) throw new Error(dbError(error.message));
}
