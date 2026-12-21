import { getLiClient } from "./lead-intel";
import { db } from "./supabase";
import { tempPassword, type Profile } from "./users";

// Client dashboard logins (portal.digitalryze.com/client-dashboard). Made in Lead intelligence ›
// Client access by owners, admins and the client's account managers. Each login belongs to one Lead
// intelligence client (profiles.li_client_id, role "client") and sees only that client.

export type ClientLogin = { id: string; email: string; name: string | null; created_at: string; last_sign_in_at: string | null };
const MISSING = "Run supabase/migrations/0038_client_logins.sql in the Supabase SQL editor first.";

// Owners, admins, and account managers who work on this client.
async function manage(me: Profile, liClientId: string) {
  if (!["owner", "admin", "account_manager"].includes(me.role)) throw new Error("Only owners, admins and account managers can give clients access.");
  return getLiClient(me, liClientId); // also checks the account manager works on this client
}

export async function listClientLogins(me: Profile, liClientId: string): Promise<{ logins: ClientLogin[]; ready: boolean }> {
  await manage(me, liClientId);
  const { data, error } = await db().from("profiles").select("id, email, full_name, created_at").eq("role", "client").eq("li_client_id", liClientId).order("created_at");
  if (error) return { logins: [], ready: false };
  const logins = await Promise.all((data ?? []).map(async (p) => {
    const { data: u } = await db().auth.admin.getUserById(p.id as string);
    return { id: p.id as string, email: p.email as string, name: (p.full_name as string | null) ?? null, created_at: p.created_at as string, last_sign_in_at: u.user?.last_sign_in_at ?? null };
  }));
  return { logins, ready: true };
}

export async function addClientLogin(me: Profile, liClientId: string, input: { email: string; name?: string }) {
  const client = await manage(me, liClientId);
  const email = String(input.email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  const name = typeof input.name === "string" && input.name.trim() ? input.name.trim().slice(0, 120) : null;
  // Fails early (before making a login) if the migration hasn't been run.
  const { error: check } = await db().from("profiles").select("li_client_id").limit(1);
  if (check) throw new Error(MISSING);
  const password = tempPassword();
  const { data, error } = await db().auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(/already/i.test(error.message) ? "Someone with this email already has a RyzeIQ login. Use a different email." : error.message);
  const { error: pErr } = await db().from("profiles").upsert({ id: data.user!.id, email, role: "client", full_name: name, li_client_id: liClientId, created_by: me.id });
  if (pErr) {
    await db().auth.admin.deleteUser(data.user!.id); // don't leave a login without its client
    throw new Error(/role_check|li_client_id/.test(pErr.message) ? MISSING : pErr.message);
  }
  return { email, password, client: client.name };
}

async function loginOf(me: Profile, id: string) {
  const { data } = await db().from("profiles").select("id, email, role, li_client_id").eq("id", id).maybeSingle();
  if (!data || data.role !== "client" || !data.li_client_id) throw new Error("Login not found.");
  await manage(me, data.li_client_id as string);
  return data as { id: string; email: string; li_client_id: string };
}

export async function resetClientPassword(me: Profile, id: string) {
  const l = await loginOf(me, id);
  const password = tempPassword();
  const { error } = await db().auth.admin.updateUserById(id, { password });
  if (error) throw error;
  return { email: l.email, password };
}

// Removes the login completely (its profile goes with it), so it can't be used again.
export async function removeClientLogin(me: Profile, id: string) {
  const l = await loginOf(me, id);
  const { error } = await db().auth.admin.deleteUser(id);
  if (error) throw error;
  return { email: l.email };
}
