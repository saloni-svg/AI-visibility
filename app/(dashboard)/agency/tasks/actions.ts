"use server";

import { revalidatePath } from "next/cache";
import { logAction } from "@/lib/activity";
import { addTaskFiles, addTaskNote, cleanTask, createTask, type EmailOutcome, fileDownloadUrl, fileUploadUrl, removeTask, removeTaskFile, setTaskStatus, taskHistory, updateTask } from "@/lib/agency-tasks";
import type { AgencyTask, TaskFile, TaskHistory, TaskInput, TaskStatus } from "@/lib/agency-shared";
import { currentProfile } from "@/lib/users";

type Result<T = object> = ({ ok: true } & T) | { error: string };

async function me(action: string | null, detail?: unknown) {
  const profile = await currentProfile();
  if (!profile) throw new Error("Your session ended. Log in again.");
  if (action) await logAction({ id: profile.id, email: profile.email }, action, detail);
  return profile;
}
const fail = (e: unknown) => ({ error: (e as Error).message || "Something went wrong." });

export async function saveTask(id: string | null, raw: Partial<TaskInput>): Promise<Result<{ task: AgencyTask; email: EmailOutcome }>> {
  try {
    const profile = await me(id ? "updateTask" : "addTask", { title: raw.title });
    const input = cleanTask(raw);
    const { task, email } = id ? await updateTask(profile, id, input) : await createTask(profile, input);
    revalidatePath("/agency/tasks");
    return { ok: true, task, email };
  } catch (e) {
    return fail(e);
  }
}

export async function changeTaskStatus(id: string, status: TaskStatus, note: string | null): Promise<Result<{ email: (EmailOutcome & { name?: string }) | null }>> {
  try {
    const profile = await me("setTaskStatus", { id, status });
    const email = await setTaskStatus(profile, id, status, note);
    revalidatePath("/agency/tasks");
    return { ok: true, email };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteTask(id: string, title: string): Promise<Result> {
  try {
    const profile = await me("removeTask", { title });
    await removeTask(profile, id);
    revalidatePath("/agency/tasks");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function loadTaskHistory(id: string): Promise<Result<{ history: TaskHistory[] }>> {
  try {
    const profile = await me(null);
    return { ok: true, history: await taskHistory(profile, id) };
  } catch (e) {
    return fail(e);
  }
}

export async function taskFileUploadUrl(name: string, size: number, taskId?: string | null): Promise<Result<{ url: string; path: string }>> {
  try {
    const profile = await me(null);
    return { ok: true, ...(await fileUploadUrl(profile, name, size, taskId)) };
  } catch (e) {
    return fail(e);
  }
}

export async function taskFileLink(taskId: string, path: string, download = true): Promise<Result<{ url: string }>> {
  try {
    const profile = await me(null);
    return { ok: true, url: await fileDownloadUrl(profile, taskId, path, download) };
  } catch (e) {
    return fail(e);
  }
}

export async function attachTaskFiles(taskId: string, files: TaskFile[]): Promise<Result<{ files: TaskFile[] }>> {
  try {
    const profile = await me("attachTaskFile", { id: taskId, files: files.map((f) => f.name) });
    const next = await addTaskFiles(profile, taskId, files);
    revalidatePath("/agency/tasks");
    return { ok: true, files: next };
  } catch (e) {
    return fail(e);
  }
}

export async function addNoteToTask(taskId: string, text: string): Promise<Result<{ notes: string }>> {
  try {
    const profile = await me("addTaskNote", { id: taskId });
    const notes = await addTaskNote(profile, taskId, text);
    revalidatePath("/agency/tasks");
    return { ok: true, notes };
  } catch (e) {
    return fail(e);
  }
}

export async function detachTaskFile(taskId: string, path: string, name: string): Promise<Result<{ files: TaskFile[] }>> {
  try {
    const profile = await me("removeTaskFile", { id: taskId, name });
    const next = await removeTaskFile(profile, taskId, path);
    revalidatePath("/agency/tasks");
    return { ok: true, files: next };
  } catch (e) {
    return fail(e);
  }
}
