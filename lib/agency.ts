import { db } from "./supabase";
import type { Profile } from "./users";

// Agency dashboard: the agency's clients. Owners and admins add, edit and remove clients; team
// members assigned to a client can edit that client. Everyone signed in can see the list.

export * from "./agency-shared";
import { CLIENT_STATUS, HEALTH, OLD_HEALTH, type AgencyClient, type ClientInput, type Health, type TeamMember } from "./agency-shared";

export const canAddClients = (me: Profile) => me.role === "owner" || me.role === "admin";
export const canEditClient = (me: Profile, c: Pick<AgencyClient, "id" | "team">) =>
  canAddClients(me) || c.team.includes(me.id) || (me.role !== "user" && (me.client_ids ?? []).includes(c.id));
// Client overview: someone's own clients. Owners, admins and account managers: the ones ticked for
// them in Profile › Users plus the ones they're on the team of. Team members (role "user"): only the
// clients an account manager (or owner/admin) shared with them, view only.
export const isMyClient = (me: Profile, c: Pick<AgencyClient, "id" | "team">) =>
  (me.client_ids ?? []).includes(c.id) || (me.role !== "user" && c.team.includes(me.id));
export const clientsFor = (me: Profile, clients: AgencyClient[]) => clients.filter((c) => isMyClient(me, c));
// Who can share a client with team members: owners and admins any client, account managers their own.
export const canShareClient = (me: Profile, c: Pick<AgencyClient, "id" | "team">) =>
  canAddClients(me) || (me.role === "account_manager" && isMyClient(me, c));

// Team members (role "user") a client can be shared with, and the clients already shared with each.
export async function shareTargets(): Promise<{ id: string; name: string; client_ids: string[] }[]> {
  const { data } = await db().from("profiles").select("*").eq("role", "user").order("full_name");
  return (data ?? []).map((p) => ({ id: p.id as string, name: (p.full_name as string)?.trim() || String(p.email).split("@")[0], client_ids: (p.client_ids as string[] | null) ?? [] }));
}

// Shares a client with exactly these team members (unticked ones lose it). Returns who has it now.
export async function shareClientWith(me: Profile, clientId: string, userIds: string[]) {
  const { data: c } = await db().from("agency_clients").select("id, name, team").eq("id", clientId).maybeSingle();
  if (!c) throw new Error("Client not found.");
  if (!canShareClient(me, { id: c.id as string, team: (c.team as string[]) ?? [] })) throw new Error("You can only share your own clients.");
  const want = new Set(userIds);
  const people = await shareTargets();
  for (const p of people) {
    const has = p.client_ids.includes(clientId);
    if (has === want.has(p.id)) continue;
    const client_ids = has ? p.client_ids.filter((x) => x !== clientId) : [...p.client_ids, clientId];
    const { error } = await db().from("profiles").update({ client_ids, updated_at: new Date().toISOString() }).eq("id", p.id).eq("role", "user");
    if (error) throw new Error(/client_ids/.test(error.message) ? "Run supabase/migrations/0034_account_managers.sql in the Supabase SQL editor first." : error.message);
  }
  return { name: c.name as string, ids: people.filter((p) => want.has(p.id)).map((p) => p.id) };
}

// Monthly reports and Lead intelligence: account managers only get their own clients.
export const onlyMine = (me: Profile) => me.role === "account_manager";

export async function listClients(): Promise<{ clients: AgencyClient[]; ready: boolean }> {
  const { data, error } = await db().from("agency_clients").select("*").order("name");
  if (error) return { clients: [], ready: false }; // migration 0017 not run yet
  // Clients saved with the old options ("working", "happy") show as Healthy.
  const clients = ((data ?? []) as AgencyClient[]).map((c) => (c.health in HEALTH ? c : { ...c, health: OLD_HEALTH[c.health as string] ?? "healthy" }));
  return { clients, ready: true };
}

export async function teamMembers(): Promise<TeamMember[]> {
  // select("*"): works before and after migration 0022 (department).
  const { data } = await db().from("profiles").select("*").neq("role", "client").order("email"); // the team: never client logins
  return (data ?? []).map((p) => ({ id: p.id, email: p.email, role: p.role, department: p.department ?? null, name: p.full_name?.trim() || p.email.split("@")[0] }));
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

// ---- AI advisor ----
import { claudeJson, hasClaude } from "./claude";
import { agencyMetrics } from "./agency-metrics";

export type AdvisorReport = {
  summary: string;
  highlights: string[];
  risks: { client: string; reason: string; action: string }[];
  actions: string[];
  answer: string;
};

const ADVISOR_SCHEMA = {
  type: "object", additionalProperties: false, required: ["summary", "highlights", "risks", "actions", "answer"],
  properties: {
    summary: { type: "string" },
    highlights: { type: "array", items: { type: "string" } },
    risks: { type: "array", items: { type: "object", additionalProperties: false, required: ["client", "reason", "action"], properties: { client: { type: "string" }, reason: { type: "string" }, action: { type: "string" } } } },
    actions: { type: "array", items: { type: "string" } },
    answer: { type: "string" },
  },
};

const ADVISOR_SYSTEM = `You are the operations advisor for a digital marketing agency (SEO, ads, social, web).
You get the agency's client list and calculated metrics (new clients, churn, retention, growth, tenure, contracts ending,
project status, services, team load). Use only this data; never invent clients, numbers or revenue.
Return:
- summary: 2-3 plain sentences on the agency's client health right now, quoting the key numbers (churn rate, new clients, net growth).
- highlights: 2-4 short observations backed by the data (what's going well or changing).
- risks: clients that need attention (status At risk / Needs attention, contract ending within 60 days, end date passed but still Active,
  team unassigned, on hold), each with the reason and one concrete next action. Most urgent first, at most 6.
- actions: 3-5 concrete next steps for the agency owner this month.
- answer: if a question is given, answer it directly from the data (say plainly when the data can't answer it, and what to record
  so it could); otherwise "".
Mention data limits only when they matter (e.g. churn needs clients marked Ended with an end date; there is no revenue field).
Plain, friendly English. No markdown.`;

// mine: Client overview (only my clients). Account managers always get only theirs.
export async function agencyAdvisor(question: string, me: Profile, mine = false): Promise<AdvisorReport> {
  if (!hasClaude()) throw new Error("The advisor needs ANTHROPIC_API_KEY in .env.");
  const [{ clients: all }, team] = await Promise.all([listClients(), teamMembers()]);
  const clients = mine || !canAddClients(me) ? clientsFor(me, all) : all;
  if (!clients.length) throw new Error("Add some clients first: the advisor works from your client list.");
  const names = new Map(team.map((t) => [t.id, t.name]));
  // Contact details are left out: the advisor doesn't need them.
  const input = {
    today: new Date().toISOString().slice(0, 10),
    metrics: agencyMetrics(clients),
    clients: clients.map((c) => ({
      name: c.name, website: c.website, location: c.location, status: c.status, project_status: c.health,
      services: c.services, team: c.team.map((id) => names.get(id) ?? "unknown"),
      start_date: c.start_date, end_date: c.end_date, notes: c.notes?.slice(0, 400) ?? null, last_updated: c.updated_at.slice(0, 10),
    })),
    question: question.trim().slice(0, 500) || null,
  };
  const { data } = await claudeJson<AdvisorReport>({ system: ADVISOR_SYSTEM, input: JSON.stringify(input), schema: ADVISOR_SCHEMA, effort: "medium", maxTokens: 4000 });
  return data;
}
