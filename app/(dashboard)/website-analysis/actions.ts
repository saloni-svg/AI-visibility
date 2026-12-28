"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { logAction } from "@/lib/activity";
import { canOpen } from "@/lib/access";
import { createAnalysis, emailReport, getAnalysis, runAnalysis } from "@/lib/site-analysis";
import { db } from "@/lib/supabase";
import { currentProfile } from "@/lib/users";

type Result<T = object> = ({ ok: true } & T) | { error: string };
const fail = (e: unknown) => ({ error: (e as Error).message || "Something went wrong." });

async function me(action: string, detail?: unknown) {
  const profile = await currentProfile();
  if (!profile) throw new Error("Your session ended. Log in again.");
  if (!canOpen(profile, "/website-analysis")) throw new Error("You can't use the website analysis.");
  await logAction({ id: profile.id, email: profile.email }, action, detail);
  return profile;
}

// Team test: runs the same analysis the website form will, in the background (1–3 minutes).
export async function startAnalysis(input: { domain: string; name: string; email: string; country: string }): Promise<Result<{ id: string }>> {
  try {
    const profile = await me("startWebsiteAnalysis", { domain: input.domain });
    const id = await createAnalysis({ ...input, source: "test", createdBy: profile.id });
    after(() => runAnalysis(id));
    revalidatePath("/website-analysis");
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}

export async function resendAnalysisEmail(id: string, to?: string): Promise<Result<{ to: string }>> {
  try {
    await me("resendWebsiteAnalysis", { id });
    const row = await getAnalysis(id);
    if (!row?.data) throw new Error("The report isn't ready yet.");
    const email = (to ?? row.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
    const r = await emailReport({ ...row, email, data: row.data });
    if (!r.sent) throw new Error(r.error ?? "The email wasn't sent.");
    await db().from("site_analyses").update({ emailed_at: new Date().toISOString(), email_error: null }).eq("id", id);
    revalidatePath("/website-analysis");
    return { ok: true, to: email };
  } catch (e) {
    return fail(e);
  }
}

export async function removeAnalysis(id: string): Promise<Result> {
  try {
    await me("removeWebsiteAnalysis", { id });
    await db().from("site_analyses").delete().eq("id", id);
    revalidatePath("/website-analysis");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
