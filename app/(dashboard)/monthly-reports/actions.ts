"use server";

import { revalidatePath } from "next/cache";
import { logAction } from "@/lib/activity";
import { canAddClients, getClient, isMyClient, onlyMine } from "@/lib/agency";
import { generateReports, loadMonth, saveEdits, saveSettings, type RecsReport, type ReportKind, type ReportSettings } from "@/lib/monthly-report";
import type { ReportEdits } from "@/lib/report-edits";
import { currentProfile } from "@/lib/users";

type Result<T = object> = ({ ok: true } & T) | { error: string };

// clientId: account managers can work on their own clients' reports (not on the connections).
async function editor(action: string | null, detail: unknown, clientId?: string) {
  const me = await currentProfile();
  if (!me) throw new Error("Your session ended. Log in again.");
  const mine = !!clientId && onlyMine(me) && isMyClient(me, await getClient(clientId).catch(() => ({ id: "", team: [] as string[] })));
  if (!canAddClients(me) && !mine) throw new Error("Only owners and admins can change monthly reports.");
  if (action) await logAction({ id: me.id, email: me.email }, action, detail);
  return me;
}

export async function saveReportSettings(s: ReportSettings): Promise<Result> {
  try {
    await editor("saveReportSettings", { client: s.client_id, ads: s.include_ads, web: s.include_web, gsc: s.include_gsc, auto: s.auto }, s.client_id);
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
    await editor("generateMonthlyReport", { client: s.client_id, month }, s.client_id);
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

// Lead analysis: connect a GoHighLevel sub-account or a monday.com account (the key is checked first).
export async function connectLeadSourceAction(input: { provider: "ghl" | "monday"; token: string; locationId?: string; name?: string }): Promise<Result<{ name: string }>> {
  try {
    const me = await editor("connectLeadSource", { provider: input.provider, location: input.locationId ?? null });
    const { connectLeadSource } = await import("@/lib/lead-sources");
    const name = await connectLeadSource(me.id, input);
    revalidatePath("/monthly-reports");
    return { ok: true, name };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function disconnectLeadSourceAction(id: string, name: string): Promise<Result> {
  try {
    await editor("disconnectLeadSource", { name });
    const { disconnectLeadSource } = await import("@/lib/lead-sources");
    await disconnectLeadSource(id);
    revalidatePath("/monthly-reports");
    return { ok: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// What the report editor needs: the sections made for the month, the generated text and the edits.
export type ReportForEdit = { kinds: ReportKind[]; recs: RecsReport | null; aiInsights: { title: string; body: string }[] | null; edits: ReportEdits | null };
export async function loadReportForEdit(clientId: string, month: string): Promise<Result<{ report: ReportForEdit }>> {
  try {
    await editor(null, null, clientId);
    const { sections, edits } = await loadMonth(clientId, month);
    const find = (k: ReportKind) => sections.find((x) => x.kind === k)?.data as any;
    return { ok: true, report: { kinds: sections.map((x) => x.kind), recs: (find("recs") as RecsReport) ?? null, aiInsights: find("ai")?.insights ?? null, edits } };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function saveReportEdits(clientId: string, month: string, edits: ReportEdits | null): Promise<Result> {
  try {
    const me = await editor(edits ? "editMonthlyReport" : "resetMonthlyReport", { client: clientId, month }, clientId);
    await saveEdits(clientId, month, edits, me.id);
    revalidatePath("/monthly-reports");
    return { ok: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
