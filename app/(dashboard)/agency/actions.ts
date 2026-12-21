"use server";

import { revalidatePath } from "next/cache";
import { logAction } from "@/lib/activity";
import { agencyAdvisor, cleanInput, createClient, deleteClient, setClientHealth, shareClientWith, teamMembers, updateClient, type AdvisorReport, type AgencyClient, type ClientInput, type Health } from "@/lib/agency";
import { currentProfile } from "@/lib/users";

type Result<T = object> = ({ ok: true } & T) | { error: string };

async function me(action: string, detail: unknown) {
  const profile = await currentProfile();
  if (!profile) throw new Error("Your session ended. Log in again.");
  await logAction({ id: profile.id, email: profile.email }, action, detail);
  return profile;
}
const fail = (e: unknown) => ({ error: (e as Error).message || "Something went wrong." });

export async function saveClient(id: string | null, raw: Partial<ClientInput>): Promise<Result<{ client: AgencyClient }>> {
  try {
    const profile = await me(id ? "updateClient" : "addClient", { name: raw.name, website: raw.website });
    const input = cleanInput(raw, await teamMembers());
    const client = id ? await updateClient(profile, id, input) : await createClient(profile, input);
    revalidatePath("/agency");
    revalidatePath("/agency/clients");
    return { ok: true, client };
  } catch (e) {
    return fail(e);
  }
}

export async function changeClientHealth(id: string, health: Health): Promise<Result> {
  try {
    const profile = await me("setClientHealth", { id, health });
    await setClientHealth(profile, id, health);
    revalidatePath("/agency");
    revalidatePath("/agency/clients");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

// Client overview › Share: the team members who see this client (view only).
export async function shareClient(id: string, userIds: string[]): Promise<Result<{ ids: string[] }>> {
  try {
    const profile = await me("shareClient", { id, people: Array.isArray(userIds) ? userIds.length : 0 });
    const r = await shareClientWith(profile, String(id), Array.isArray(userIds) ? userIds.map(String) : []);
    revalidatePath("/agency/clients");
    return { ok: true, ids: r.ids };
  } catch (e) {
    return fail(e);
  }
}

export async function removeClient(id: string, name: string): Promise<Result> {
  try {
    const profile = await me("removeClient", { name });
    await deleteClient(profile, id);
    revalidatePath("/agency");
    revalidatePath("/agency/clients");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function askAgencyAdvisor(question: string, mine = false): Promise<Result<{ report: AdvisorReport }>> {
  try {
    const profile = await me("askAgencyAdvisor", { question });
    return { ok: true, report: await agencyAdvisor(question, profile, mine === true) };
  } catch (e) {
    return fail(e);
  }
}
