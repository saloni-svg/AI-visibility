import { DEPARTMENTS, type Departments } from "./agency-shared";
import { db } from "./supabase";
import type { Profile } from "./users";

// Task management departments: Designing, Development and Marketing, plus any the owner adds
// (table "departments", migration 0032). Before that migration has run, the first three.
export async function listDepartments(): Promise<Departments> {
  const { data, error } = await db().from("departments").select("key, label").order("created_at").order("label");
  if (error || !data?.length) return { ...DEPARTMENTS };
  return Object.fromEntries(data.map((d) => [d.key as string, d.label as string]));
}

export async function addDepartment(me: Profile, label: string): Promise<{ key: string; label: string }> {
  if (me.role !== "owner") throw new Error("Only the owner can add departments.");
  const name = label.trim().replace(/\s+/g, " ").slice(0, 40);
  if (!name) throw new Error("Write the department's name.");
  const key = name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  if (!key) throw new Error("Use letters or numbers in the department's name.");
  const current = await listDepartments();
  if (current[key] || Object.values(current).some((v) => v.toLowerCase() === name.toLowerCase())) throw new Error(`${name} is already a department.`);
  const { error } = await db().from("departments").insert({ key, label: name, created_by: me.id });
  if (error) throw new Error(/departments/.test(error.message) ? "Run supabase/migrations/0032_lead_quality_and_departments.sql in the Supabase SQL editor first." : error.message);
  return { key, label: name };
}

// Fix a department's spelling. Its key stays the same, so users, tasks and access rules keep it.
export async function renameDepartment(me: Profile, key: string, label: string): Promise<{ key: string; label: string }> {
  if (me.role !== "owner") throw new Error("Only the owner can change departments.");
  const name = label.trim().replace(/\s+/g, " ").slice(0, 40);
  if (!name) throw new Error("Write the department's name.");
  const current = await listDepartments();
  if (!current[key]) throw new Error("That department no longer exists. Reload the page.");
  if (Object.entries(current).some(([k, v]) => k !== key && v.toLowerCase() === name.toLowerCase())) throw new Error(`${name} is already a department.`);
  const { error } = await db().from("departments").update({ label: name }).eq("key", key);
  if (error) throw new Error(/departments/.test(error.message) ? "Run supabase/migrations/0032_lead_quality_and_departments.sql in the Supabase SQL editor first." : error.message);
  return { key, label: name };
}

// Remove a department: its users and tasks are left with no department.
export async function removeDepartment(me: Profile, key: string): Promise<{ users: number; tasks: number }> {
  if (me.role !== "owner") throw new Error("Only the owner can remove departments.");
  const [{ count: users }, { count: tasks }] = await Promise.all([
    db().from("profiles").update({ department: null }, { count: "exact" }).eq("department", key),
    db().from("agency_tasks").update({ department: null }, { count: "exact" }).eq("department", key),
  ]);
  const { error } = await db().from("departments").delete().eq("key", key);
  if (error) throw new Error(/departments/.test(error.message) ? "Run supabase/migrations/0032_lead_quality_and_departments.sql in the Supabase SQL editor first." : error.message);
  return { users: users ?? 0, tasks: tasks ?? 0 };
}
