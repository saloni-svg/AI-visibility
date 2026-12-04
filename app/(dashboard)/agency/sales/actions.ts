"use server";

import { revalidatePath } from "next/cache";
import { logAction } from "@/lib/activity";
import { cleanLead, createLead, removeLead, setLeadStage, updateLead } from "@/lib/agency-sales";
import type { Lead, LeadInput, LeadStage } from "@/lib/agency-shared";
import { currentProfile } from "@/lib/users";

type Result<T = object> = ({ ok: true } & T) | { error: string };

async function me(action: string, detail: unknown) {
  const profile = await currentProfile();
  if (!profile) throw new Error("Your session ended. Log in again.");
  await logAction({ id: profile.id, email: profile.email }, action, detail);
  return profile;
}
const fail = (e: unknown) => ({ error: (e as Error).message || "Something went wrong." });

export async function saveLead(id: string | null, raw: Partial<LeadInput>): Promise<Result<{ lead: Lead }>> {
  try {
    const profile = await me(id ? "updateLead" : "addLead", { name: raw.name });
    const input = cleanLead(raw, profile);
    const lead = id ? await updateLead(profile, id, input) : await createLead(profile, input);
    revalidatePath("/agency/sales");
    return { ok: true, lead };
  } catch (e) {
    return fail(e);
  }
}

export async function changeLeadStage(id: string, stage: LeadStage, lostReason: string | null): Promise<Result> {
  try {
    const profile = await me("setLeadStage", { id, stage });
    await setLeadStage(profile, id, stage, lostReason);
    revalidatePath("/agency/sales");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteLead(id: string, name: string): Promise<Result> {
  try {
    const profile = await me("removeLead", { name });
    await removeLead(profile, id);
    revalidatePath("/agency/sales");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
