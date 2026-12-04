import { db } from "./supabase";
import type { Profile } from "./users";
import { DEPARTMENTS, TASK_STATUS, type AgencyTask, type Department, type TaskHistory, type TaskInput, type TaskStatus } from "./agency-shared";

// Agency › Task management.
//   Owners and admins see every task (and can filter by department).
//   Users see their own tasks (assigned to them or added by them) plus their department's work:
//   tasks in their department and tasks assigned to people in their department. A user without a
//   department sees only their own.
// Everyone adds tasks and changes the status of tasks they can see. Owners and admins, whoever
// added the task and whoever it's assigned to can edit it; owners, admins and whoever added it can
// remove it. Each status change is saved with its date and time in agency_task_history.

export const isManager = (me: Pick<Profile, "role">) => me.role === "owner" || me.role === "admin";

// Everyone's department, by user id.
async function departments(): Promise<Map<string, Department | null>> {
  const { data } = await db().from("profiles").select("*");
  return new Map((data ?? []).map((p) => [p.id as string, (p.department ?? null) as Department | null]));
}

export function canSeeTask(me: Profile, t: Pick<AgencyTask, "assignee" | "created_by" | "department">, deptOf: Map<string, Department | null>) {
  if (isManager(me) || t.assignee === me.id || t.created_by === me.id) return true;
  const mine = me.department ?? null;
  if (!mine) return false;
  return t.department === mine || (!!t.assignee && deptOf.get(t.assignee) === mine);
}
export const canEditTask = (me: Profile, t: Pick<AgencyTask, "created_by" | "assignee">) => isManager(me) || t.created_by === me.id || t.assignee === me.id;
export const canRemoveTask = (me: Profile, t: Pick<AgencyTask, "created_by">) => isManager(me) || t.created_by === me.id;

const SETUP = "Run supabase/migrations/0021_agency_tasks.sql in the Supabase SQL editor to use Task management.";
const dbError = (m: string) => (/agency_task|does not exist|schema cache/.test(m) ? SETUP : m);

export async function listTasks(me: Profile): Promise<{ tasks: AgencyTask[]; ready: boolean }> {
  const [{ data, error }, deptOf] = await Promise.all([
    db().from("agency_tasks").select("*").order("due_date", { ascending: true, nullsFirst: false }).order("created_at", { ascending: false }),
    departments(),
  ]);
  if (error) return { tasks: [], ready: false }; // migration 0021 not run yet
  return { tasks: ((data ?? []) as AgencyTask[]).filter((t) => canSeeTask(me, t, deptOf)), ready: true };
}

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

// Checks and tidies what the form sent.
export function cleanTask(raw: Partial<TaskInput>): TaskInput {
  const title = text(raw.title, 200);
  if (!title) throw new Error("Write what needs to be done.");
  const uuid = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  return {
    title,
    client_id: uuid(raw.client_id),
    assignee: uuid(raw.assignee),
    department: raw.department && raw.department in DEPARTMENTS ? raw.department : null,
    due_date: typeof raw.due_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.due_date) ? raw.due_date : null,
    notes: text(raw.notes, 2000),
  };
}

async function getTask(id: string): Promise<AgencyTask> {
  const { data, error } = await db().from("agency_tasks").select("*").eq("id", id).single();
  if (error) throw new Error(dbError(error.message).startsWith("Run") ? SETUP : "Task not found.");
  return data as AgencyTask;
}

async function addHistory(taskId: string, status: TaskStatus, note: string | null, by: string) {
  await db().from("agency_task_history").insert({ task_id: taskId, status, note, changed_by: by });
}

// No department chosen: take the assigned person's department.
async function withDepartment(input: TaskInput): Promise<TaskInput> {
  if (input.department || !input.assignee) return input;
  return { ...input, department: (await departments()).get(input.assignee) ?? null };
}

async function visibleTask(me: Profile, id: string) {
  const t = await getTask(id);
  if (!isManager(me) && !canSeeTask(me, t, await departments())) throw new Error("Task not found.");
  return t;
}

export async function createTask(me: Profile, raw: TaskInput) {
  const input = await withDepartment(raw);
  const now = new Date().toISOString();
  const { data, error } = await db().from("agency_tasks")
    .insert({ ...input, status: "todo", status_at: now, status_by: me.id, created_by: me.id }).select("*").single();
  if (error) throw new Error(dbError(error.message));
  await addHistory(data.id, "todo", null, me.id);
  return data as AgencyTask;
}

export async function updateTask(me: Profile, id: string, raw: TaskInput) {
  const current = await visibleTask(me, id);
  const input = await withDepartment(raw);
  if (!canEditTask(me, current)) throw new Error("You can only edit tasks you added or that are assigned to you.");
  const { data, error } = await db().from("agency_tasks").update({ ...input, updated_at: new Date().toISOString() }).eq("id", id).select("*").single();
  if (error) throw new Error(dbError(error.message));
  return data as AgencyTask;
}

export async function setTaskStatus(me: Profile, id: string, status: TaskStatus, note: string | null) {
  if (!(status in TASK_STATUS)) throw new Error("Unknown status.");
  const changes = status === "need_changes" ? text(note, 2000) : null;
  if (status === "need_changes" && !changes) throw new Error("Write what changes are needed.");
  await visibleTask(me, id);
  const now = new Date().toISOString();
  const { error } = await db().from("agency_tasks")
    .update({ status, status_at: now, status_by: me.id, change_note: changes, updated_at: now }).eq("id", id);
  if (error) throw new Error(dbError(error.message));
  await addHistory(id, status, changes, me.id);
}

export async function removeTask(me: Profile, id: string) {
  const current = await visibleTask(me, id);
  if (!canRemoveTask(me, current)) throw new Error("Only owners, admins or whoever added the task can remove it.");
  const { error } = await db().from("agency_tasks").delete().eq("id", id);
  if (error) throw new Error(dbError(error.message));
}

export async function taskHistory(me: Profile, id: string): Promise<TaskHistory[]> {
  await visibleTask(me, id);
  const { data, error } = await db().from("agency_task_history").select("id, status, note, changed_by, created_at").eq("task_id", id).order("created_at", { ascending: false }).limit(50);
  if (error) throw new Error(dbError(error.message));
  return (data ?? []) as TaskHistory[];
}
