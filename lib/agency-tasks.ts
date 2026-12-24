import { db } from "./supabase";
import { listDepartments } from "./departments";
import type { Profile } from "./users";
import { appUrl, emailReady, escapeHtml, sendEmail } from "./email";
import { clientsOf, deptName, TASK_FILE_MAX, TASK_FILE_MAX_MB, TASK_FILES_MAX, TASK_STATUS, assigneesOf, type AgencyTask, type TaskFile, type Department, type TaskHistory, type TaskInput, type TaskStatus } from "./agency-shared";

// Agency › Task management.
//   Owners and admins see every task (and can filter by department).
//   Users see their own tasks (assigned to them or added by them) plus their department's work:
//   tasks in their department and tasks assigned to people in their department. A user without a
//   department sees only their own.
// Only owners, admins and account managers add, edit and remove tasks; everyone changes the status of the tasks they
// can see. The person a task is assigned to gets an email (lib/email.ts) with the details. Each status change is saved with its date and time in agency_task_history.

// Owners, admins and account managers run Task management (add, edit, remove, see every task).
export const isManager = (me: Pick<Profile, "role">) => me.role === "owner" || me.role === "admin" || me.role === "account_manager";

// Everyone's department, by user id.
async function departments(): Promise<Map<string, Department | null>> {
  const { data } = await db().from("profiles").select("*").neq("role", "client");
  return new Map((data ?? []).map((p) => [p.id as string, (p.department ?? null) as Department | null]));
}

export function canSeeTask(me: Profile, t: Pick<AgencyTask, "assignee" | "assignees" | "created_by" | "department">, deptOf: Map<string, Department | null>) {
  const people = assigneesOf(t);
  if (isManager(me) || people.includes(me.id) || t.created_by === me.id) return true;
  const mine = me.department ?? null;
  if (!mine) return false;
  return t.department === mine || people.some((id) => deptOf.get(id) === mine);
}
export const canEditTask = (me: Profile) => isManager(me);
export const canRemoveTask = (me: Profile) => isManager(me);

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
  const assignees = [...new Set([...(Array.isArray(raw.assignees) ? raw.assignees : []), raw.assignee].map(uuid).filter((x): x is string => !!x))].slice(0, 30);
  const client_ids = [...new Set([...(Array.isArray(raw.client_ids) ? raw.client_ids : []), raw.client_id].map(uuid).filter((x): x is string => !!x))].slice(0, 50);
  return {
    title,
    client_id: client_ids[0] ?? null,
    client_ids,
    assignee: assignees[0] ?? null,
    assignees,
    department: typeof raw.department === "string" && /^[a-z0-9_]{1,40}$/.test(raw.department) ? raw.department : null,
    due_date: typeof raw.due_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.due_date) ? raw.due_date : null,
    notes: text(raw.notes, 2000),
    attachments: cleanFiles(raw.attachments),
    known: Array.isArray(raw.known) ? raw.known.filter((x): x is string => typeof x === "string").slice(0, 50) : undefined,
  };
}

// ---- Files (private storage bucket "task-files", migration 0028) ----
const BUCKET = "task-files";
const ASSIGNEES_SETUP = "Run supabase/migrations/0040_task_assignees.sql in the Supabase SQL editor to assign a task to more than one person.";
const CLIENTS_SETUP = "Run supabase/migrations/0041_task_clients.sql in the Supabase SQL editor to choose more than one client for a task.";
const FILES_SETUP = "Run supabase/migrations/0028_task_files.sql in the Supabase SQL editor to attach files to tasks.";

function cleanFiles(raw: unknown): TaskFile[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.filter((f) => f && typeof f.path === "string" && /^tasks\/[0-9a-f-]{36}\/[^/]{1,200}$/i.test(f.path) && !seen.has(f.path) && seen.add(f.path))
    .slice(0, TASK_FILES_MAX)
    .map((f) => ({
      path: f.path, name: String(f.name ?? "file").slice(0, 200), size: Math.max(0, Number(f.size) || 0), type: String(f.type ?? "").slice(0, 120),
      ...(typeof f.by === "string" && /^[0-9a-f-]{36}$/i.test(f.by) ? { by: f.by } : {}), ...(typeof f.at === "string" ? { at: f.at.slice(0, 30) } : {}),
    }));
}

// Where the browser uploads a file to (a one-time link straight to storage, so big files don't go
// through the server). Only owners and admins attach files.
// Owners and admins attach files while adding or editing a task; everyone else attaches files to a
// task they can see (taskId).
export async function fileUploadUrl(me: Profile, name: string, size: number, taskId?: string | null) {
  if (!isManager(me)) {
    if (!taskId) throw new Error("Open the task to attach a file to it.");
    await visibleTask(me, taskId);
  }
  if (!(size > 0)) throw new Error("That file is empty.");
  if (size > TASK_FILE_MAX) throw new Error(`"${name}" is bigger than ${TASK_FILE_MAX_MB} MB, the most a file can be.`);
  const safeName = name.normalize("NFKD").replace(/[^\w.\- ()]+/g, "_").replace(/\s+/g, " ").trim().slice(-120) || "file";
  const path = `tasks/${crypto.randomUUID()}/${safeName}`;
  const store = db().storage.from(BUCKET);
  let r = await store.createSignedUploadUrl(path);
  if (r.error && /not found|does not exist/i.test(r.error.message)) {
    // Bucket missing (migration 0028 not run): make it.
    const made = await db().storage.createBucket(BUCKET, { public: false, fileSizeLimit: TASK_FILE_MAX });
    if (made.error && !/already exists/i.test(made.error.message)) throw new Error(FILES_SETUP);
    r = await store.createSignedUploadUrl(path);
  }
  if (r.error || !r.data) throw new Error(r.error?.message ?? "Couldn't prepare the upload.");
  return { url: r.data.signedUrl, path };
}

// Anyone who can see a task adds files to it (after uploading them); everyone who can see the task
// sees them. A file can be removed by the person who added it, or by an owner or admin.
export async function addTaskFiles(me: Profile, taskId: string, files: TaskFile[]) {
  const t = await visibleTask(me, taskId);
  const now = new Date().toISOString();
  const have = t.attachments ?? [];
  const added = cleanFiles(files).filter((f) => !have.some((h) => h.path === f.path)).map((f) => ({ ...f, by: me.id, at: now }));
  if (!added.length) return have;
  if (have.length + added.length > TASK_FILES_MAX) throw new Error(`A task can have up to ${TASK_FILES_MAX} files.`);
  const next = [...have, ...added];
  const { error } = await db().from("agency_tasks").update({ attachments: next, updated_at: now }).eq("id", taskId);
  if (error) throw new Error(/attachments/.test(error.message) ? FILES_SETUP : dbError(error.message));
  return next;
}

// Anyone who can see a task adds a note to it. Notes are added under the task's notes with the
// writer's name and the date, so nothing already written is changed.
export async function addTaskNote(me: Profile, taskId: string, text: string) {
  const t = await visibleTask(me, taskId);
  const note = text.trim().slice(0, 4000);
  if (!note) throw new Error("Write the note first.");
  const when = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  const line = `${me.full_name || me.email} · ${when}: ${note}`;
  const notes = t.notes?.trim() ? `${t.notes.trim()}\n\n${line}` : line;
  const { error } = await db().from("agency_tasks").update({ notes, updated_at: new Date().toISOString() }).eq("id", taskId);
  if (error) throw new Error(dbError(error.message));
  return notes;
}

export async function removeTaskFile(me: Profile, taskId: string, path: string) {
  const t = await visibleTask(me, taskId);
  const f = (t.attachments ?? []).find((x) => x.path === path);
  if (!f) return t.attachments ?? [];
  if (!isManager(me) && f.by !== me.id) throw new Error("Only the person who attached this file, or an owner, admin or account manager, can remove it.");
  const next = (t.attachments ?? []).filter((x) => x.path !== path);
  const { error } = await db().from("agency_tasks").update({ attachments: next, updated_at: new Date().toISOString() }).eq("id", taskId);
  if (error) throw new Error(dbError(error.message));
  await dropUnusedFiles([path]).catch(() => null);
  return next;
}

// A short-lived download link, for anyone who can see the task.
// download: true saves the file; false opens it in the browser (PDFs, images, videos, text…).
export async function fileDownloadUrl(me: Profile, taskId: string, path: string, download = true) {
  const t = await visibleTask(me, taskId);
  const f = (t.attachments ?? []).find((x) => x.path === path);
  if (!f) throw new Error("File not found.");
  const { data, error } = await db().storage.from(BUCKET).createSignedUrl(path, 600, download ? { download: f.name } : undefined);
  if (error || !data) throw new Error(error?.message ?? "Couldn't open the file.");
  return data.signedUrl;
}

// Deletes files no task uses any more (a duplicated task shares files with the original).
async function dropUnusedFiles(paths: string[]) {
  const gone: string[] = [];
  for (const p of paths) {
    const { count } = await db().from("agency_tasks").select("id", { count: "exact", head: true }).contains("attachments", [{ path: p }]);
    if (!count) gone.push(p);
  }
  if (gone.length) await db().storage.from(BUCKET).remove(gone);
}

// Saving before migrations 0028 / 0040 / 0041 were run: say what to do if needed; otherwise save as before.
async function writeTask<T>(input: TaskInput, run: (row: Partial<TaskInput>) => PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  let row: Partial<TaskInput> = input;
  let { data, error } = await run(row);
  // A migration not run yet: leave out that column, unless the task really needs it.
  for (let i = 0; i < 3 && error; i++) {
    if (/client_ids/.test(error.message)) {
      if (input.client_ids.length > 1) throw new Error(CLIENTS_SETUP); // 0041
      const { client_ids: _c, ...rest } = row; row = rest;
    } else if (/assignees/.test(error.message)) {
      if (input.assignees.length > 1) throw new Error(ASSIGNEES_SETUP); // 0040
      const { assignees: _p, ...rest } = row; row = rest;
    } else if (/attachments/.test(error.message)) {
      if (input.attachments.length) throw new Error(FILES_SETUP); // 0028
      const { attachments: _a, ...rest } = row; row = rest;
    } else break;
    ({ data, error } = await run(row));
  }
  if (error) throw new Error(dbError(error.message));
  return data as T;
}

async function getTask(id: string): Promise<AgencyTask> {
  const { data, error } = await db().from("agency_tasks").select("*").eq("id", id).single();
  if (error) throw new Error(dbError(error.message).startsWith("Run") ? SETUP : "Task not found.");
  return data as AgencyTask;
}

async function addHistory(taskId: string, status: TaskStatus, note: string | null, by: string) {
  await db().from("agency_task_history").insert({ task_id: taskId, status, note, changed_by: by });
}

// No department chosen: take the (first) assigned person's department.
async function withDepartment(input: TaskInput): Promise<TaskInput> {
  if (input.department || !input.assignee) return input;
  return { ...input, department: (await departments()).get(input.assignee) ?? null };
}

async function visibleTask(me: Profile, id: string) {
  const t = await getTask(id);
  if (!isManager(me) && !canSeeTask(me, t, await departments())) throw new Error("Task not found.");
  return t;
}

export type EmailOutcome = { to: string; sent: boolean; error?: string } | null;

// Emails everyone in "who" (people newly given the task, not the person assigning it); one outcome for the form.
async function emailAssignees(me: Profile, task: AgencyTask, who: string[]): Promise<EmailOutcome> {
  const results = (await Promise.all(who.filter((id) => id !== me.id).map((id) => emailAssignee(me, task, id)))).filter((r): r is NonNullable<EmailOutcome> => !!r);
  if (!results.length) return null;
  const failed = results.filter((r) => !r.sent);
  return failed.length
    ? { to: failed.map((r) => r.to).join(", "), sent: false, error: failed[0].error }
    : { to: results.map((r) => r.to).join(", "), sent: true };
}

// The task's client names, joined ("A, B"), or null for an internal task.
async function clientNames(task: AgencyTask): Promise<string | null> {
  const ids = clientsOf(task);
  if (!ids.length) return null;
  const { data } = await db().from("agency_clients").select("id, name").in("id", ids);
  const name = new Map((data ?? []).map((c: { id: string; name: string }) => [c.id, c.name]));
  return ids.map((id) => name.get(id)).filter(Boolean).join(", ") || null;
}

// "A task was assigned to you": what, for which client, who assigned it, due date, notes, link.
async function emailAssignee(me: Profile, task: AgencyTask, personId: string): Promise<EmailOutcome> {
  const { data: person } = await db().from("profiles").select("email, full_name").eq("id", personId).maybeSingle();
  if (!person?.email) return null;
  if (!emailReady()) return { to: person.email, sent: false, error: "Email isn't set up yet." };
  const client = await clientNames(task);
  const by = me.full_name?.trim() || me.email;
  const name = person.full_name?.trim().split(/\s+/)[0] || "there";
  const due = task.due_date ? new Date(`${task.due_date}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", year: "numeric" }) : "No due date";
  const link = `${appUrl()}/agency/tasks`;
  const rows: [string, string][] = [
    ["Task", task.title], ["Client", client ?? "Internal (no client)"], ["Department", task.department ? deptName(await listDepartments(), task.department) : "–"],
    ["Due date", due], ["Assigned by", by], ["Status", TASK_STATUS[task.status]],
  ];
  if (task.notes) rows.push(["Notes", task.notes]);
  if (task.attachments?.length) rows.push(["Files", `${task.attachments.map((f) => f.name).join(", ")} (open the task in RyzeIQ to download)`]);
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#15171c;max-width:560px">
<p style="font-size:15px">Hi ${escapeHtml(name)},</p>
<p style="font-size:15px"><b>${escapeHtml(by)}</b> assigned you a task in RyzeIQ.</p>
<table style="border-collapse:collapse;width:100%;font-size:14px;margin:12px 0">${rows.map(([k, v]) =>
    `<tr><td style="padding:8px 12px;border:1px solid #e3e5e9;background:#f6f7f9;width:120px;color:#5b6170">${k}</td><td style="padding:8px 12px;border:1px solid #e3e5e9;white-space:pre-line">${escapeHtml(v)}</td></tr>`).join("")}</table>
<p><a href="${link}" style="display:inline-block;background:#15171c;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-size:14px">Open Task management</a></p>
</div>`;
  const text = `Hi ${name},\n\n${by} assigned you a task in RyzeIQ.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nOpen Task management: ${link}\n`;
  const r = await sendEmail({ to: person.email, subject: `New task: ${task.title}${client ? ` (${client})` : ""} – due ${task.due_date ? due : "no date"}`, html, text, replyTo: me.email });
  return { to: person.email, ...r };
}

export async function createTask(me: Profile, raw: TaskInput) {
  if (!isManager(me)) throw new Error("Only owners, admins and account managers can add tasks.");
  const input = await withDepartment(raw);
  const now = new Date().toISOString();
  input.attachments = input.attachments.map((f) => ({ ...f, by: f.by ?? me.id, at: f.at ?? now }));
  delete input.known;
  const task = await writeTask<AgencyTask>(input, (row) => db().from("agency_tasks")
    .insert({ ...row, status: "todo", status_at: now, status_by: me.id, created_by: me.id }).select("*").single());
  await addHistory(task.id, "todo", null, me.id);
  return { task, email: await emailAssignees(me, task, assigneesOf(task)) };
}

export async function updateTask(me: Profile, id: string, raw: TaskInput) {
  const current = await visibleTask(me, id);
  const input = await withDepartment(raw);
  if (!canEditTask(me)) throw new Error("Only owners, admins and account managers can edit tasks.");
  // Files: keep any added by someone else while the form was open; drop only the ones removed in it.
  const known = new Set(input.known ?? (current.attachments ?? []).map((f) => f.path));
  const formPaths = new Set(input.attachments.map((f) => f.path));
  input.attachments = [
    ...(current.attachments ?? []).filter((f) => !known.has(f.path) || formPaths.has(f.path)),
    ...input.attachments.filter((f) => !(current.attachments ?? []).some((c) => c.path === f.path)).map((f) => ({ ...f, by: f.by ?? me.id, at: f.at ?? new Date().toISOString() })),
  ].slice(0, TASK_FILES_MAX);
  delete input.known;
  const task = await writeTask<AgencyTask>(input, (row) => db().from("agency_tasks").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id).select("*").single());
  const kept = new Set(input.attachments.map((f) => f.path));
  await dropUnusedFiles((current.attachments ?? []).map((f) => f.path).filter((p) => !kept.has(p))).catch(() => null);
  // Given to someone new: email them.
  const before = new Set(assigneesOf(current));
  return { task, email: await emailAssignees(me, task, assigneesOf(task).filter((id) => !before.has(id))) };
}

export async function setTaskStatus(me: Profile, id: string, status: TaskStatus, note: string | null) {
  if (!(status in TASK_STATUS)) throw new Error("Unknown status.");
  const changes = status === "need_changes" ? text(note, 2000) : null;
  if (status === "need_changes" && !changes) throw new Error("Write what changes are needed.");
  const before = await visibleTask(me, id);
  const now = new Date().toISOString();
  const { error } = await db().from("agency_tasks")
    .update({ status, status_at: now, status_by: me.id, change_note: changes, updated_at: now }).eq("id", id);
  if (error) throw new Error(dbError(error.message));
  await addHistory(id, status, changes, me.id);
  // Waiting for internal approval: tell whoever assigned the task.
  return status === "internal_approval" && before.status !== "internal_approval" ? emailAssigner(me, { ...before, status }) : null;
}

// "<person> is waiting for your internal approval on <task>": to the person who assigned it.
async function emailAssigner(me: Profile, task: AgencyTask): Promise<(EmailOutcome & { name?: string }) | null> {
  if (!task.created_by || task.created_by === me.id) return null;
  const { data: person } = await db().from("profiles").select("email, full_name").eq("id", task.created_by).maybeSingle();
  if (!person?.email) return null;
  const name = person.full_name?.trim() || person.email;
  if (!emailReady()) return { to: person.email, name, sent: false, error: "Email isn't set up yet." };
  const client = await clientNames(task);
  const by = me.full_name?.trim() || me.email;
  const first = person.full_name?.trim().split(/\s+/)[0] || "there";
  const due = task.due_date ? new Date(`${task.due_date}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", year: "numeric" }) : "No due date";
  const link = `${appUrl()}/agency/tasks`;
  const rows: [string, string][] = [
    ["Task", task.title], ["Client", client ?? "Internal (no client)"], ["Department", task.department ? deptName(await listDepartments(), task.department) : "–"],
    ["Due date", due], ["Waiting on", "Your internal approval"], ["Sent by", by],
  ];
  if (task.attachments?.length) rows.push(["Files", `${task.attachments.map((f) => f.name).join(", ")} (open the task in RyzeIQ to see them)`]);
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#15171c;max-width:560px">
<p style="font-size:15px">Hi ${escapeHtml(first)},</p>
<p style="font-size:15px"><b>${escapeHtml(by)}</b> moved a task you assigned to <b>Waiting for internal approval</b>. Please review it.</p>
<table style="border-collapse:collapse;width:100%;font-size:14px;margin:12px 0">${rows.map(([k, v]) =>
    `<tr><td style="padding:8px 12px;border:1px solid #e3e5e9;background:#f6f7f9;width:120px;color:#5b6170">${k}</td><td style="padding:8px 12px;border:1px solid #e3e5e9;white-space:pre-line">${escapeHtml(v)}</td></tr>`).join("")}</table>
<p><a href="${link}" style="display:inline-block;background:#15171c;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-size:14px">Open Task management</a></p>
</div>`;
  const text = `Hi ${first},\n\n${by} moved a task you assigned to "Waiting for internal approval". Please review it.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nOpen Task management: ${link}\n`;
  const r = await sendEmail({ to: person.email, subject: `Waiting for your approval: ${task.title}${client ? ` (${client})` : ""} – from ${by}`, html, text, replyTo: me.email });
  return { to: person.email, name, ...r };
}

export async function removeTask(me: Profile, id: string) {
  const current = await visibleTask(me, id);
  if (!canRemoveTask(me) || !current) throw new Error("Only owners, admins and account managers can remove tasks.");
  const { error } = await db().from("agency_tasks").delete().eq("id", id);
  if (error) throw new Error(dbError(error.message));
  await dropUnusedFiles((current.attachments ?? []).map((f) => f.path)).catch(() => null);
}

export async function taskHistory(me: Profile, id: string): Promise<TaskHistory[]> {
  await visibleTask(me, id);
  const { data, error } = await db().from("agency_task_history").select("id, status, note, changed_by, created_at").eq("task_id", id).order("created_at", { ascending: false }).limit(50);
  if (error) throw new Error(dbError(error.message));
  return (data ?? []) as TaskHistory[];
}
