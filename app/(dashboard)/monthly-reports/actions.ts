"use server";

import { revalidatePath } from "next/cache";
import { logAction } from "@/lib/activity";
import { canAddClients } from "@/lib/agency";
import { generateReports, saveSettings, type ReportKind, type ReportSettings } from "@/lib/monthly-report";
import { currentProfile } from "@/lib/users";

type Result<T = object> = ({ ok: true } & T) | { error: string };

async function editor(action: string, detail: unknown) {
  const me = await currentProfile();
  if (!me) throw new Error("Your session ended. Log in again.");
  if (!canAddClients(me)) throw new Error("Only owners and admins can change monthly reports.");
  await logAction({ id: me.id, email: me.email }, action, detail);
}

export async function saveReportSettings(s: ReportSettings): Promise<Result> {
  try {
    await editor("saveReportSettings", { client: s.client_id, ads: s.include_ads, web: s.include_web, gsc: s.include_gsc, auto: s.auto });
    await saveSettings(s);
    revalidatePath("/monthly-reports");
    return { ok: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function generateMonthlyReport(s: ReportSettings, month: string, only?: ReportKind[]): Promise<Result<{ made: string[]; failed: string[]; missing: string[] }>> {
  try {
    if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("Pick a month.");
    await editor("generateMonthlyReport", { client: s.client_id, month });
    await saveSettings(s);
    const { results, missing } = await generateReports(s, month, only);
    revalidatePath("/monthly-reports");
    return { ok: true, made: results.filter((r) => r.ok).map((r) => r.kind), failed: results.filter((r) => !r.ok).map((r) => `${r.kind}: ${"error" in r ? r.error : ""}`), missing };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function disconnectGoogleBusinessAgency(id: string, email: string | null): Promise<Result> {
  try {
    await editor("disconnectGoogleBusinessAgency", { email });
    const { disconnectAgencyGbp } = await import("@/lib/gbp-agency");
    await disconnectAgencyGbp(id);
    revalidatePath("/monthly-reports");
    return { ok: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
