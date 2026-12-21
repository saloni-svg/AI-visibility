"use server";

import { revalidatePath } from "next/cache";
import { writeLog } from "@/lib/activity";
import { authClient } from "@/lib/auth";
import { currentProfile, updateProfile } from "@/lib/users";

type Result = { ok: true } | { error: string };
const fail = (e: unknown): Result => ({ error: (e as Error).message || "Something went wrong." });

async function me() {
  const p = await currentProfile();
  if (!p) throw new Error("Your session ended. Sign in again.");
  return p;
}

// Client dashboard › Settings: their own name, phone and job title (email can't be changed).
export async function saveClientProfile(fields: { full_name: string; phone: string; job_title: string }): Promise<Result> {
  try {
    const p = await me();
    if (!String(fields.full_name ?? "").trim()) throw new Error("Enter your name.");
    await updateProfile(p, p.id, { full_name: fields.full_name, phone: fields.phone, job_title: fields.job_title });
    await writeLog({ id: p.id, email: p.email }, "updateProfile", {}).catch(() => null);
    revalidatePath("/client-dashboard", "layout");
    return { ok: true };
  } catch (e) { return fail(e); }
}

// Client dashboard › Settings: change their own password.
export async function changeClientPassword(password: string): Promise<Result> {
  try {
    const p = await me();
    if (typeof password !== "string" || password.length < 8) throw new Error("Use a password of at least 8 characters.");
    const { error } = await (await authClient()).auth.updateUser({ password });
    if (error) throw new Error(error.message);
    await writeLog({ id: p.id, email: p.email }, "changePassword", {}).catch(() => null);
    return { ok: true };
  } catch (e) { return fail(e); }
}
