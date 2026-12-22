"use server";

import { revalidatePath } from "next/cache";
import { logAction } from "@/lib/activity";
import { connectVapi, disconnectVapi, vapiCall, vapiCalls } from "@/lib/vapi";
import type { VoicePeriod } from "@/lib/vapi-shared";
import { currentProfile } from "@/lib/users";

async function me() {
  const p = await currentProfile();
  if (!p) throw new Error("Your session ended. Sign in again.");
  return p;
}
const fail = (e: unknown) => ({ error: (e as Error).message || "Something went wrong." });

export async function loadVoiceCalls(period: VoicePeriod) {
  try { return { calls: await vapiCalls(await me(), period) }; } catch (e) { return fail(e); }
}
export async function loadVoiceCall(id: string) {
  try { return { call: await vapiCall(await me(), id) }; } catch (e) { return fail(e); }
}
export async function connectVapiKey(apiKey: string) {
  try {
    const p = await me();
    await logAction(p, "connectVapi", {});
    await connectVapi(p, apiKey);
    revalidatePath("/voice-agent");
    return { ok: true as const };
  } catch (e) { return fail(e); }
}
export async function disconnectVapiKey() {
  try {
    const p = await me();
    await logAction(p, "disconnectVapi", {});
    await disconnectVapi(p);
    revalidatePath("/voice-agent");
    return { ok: true as const };
  } catch (e) { return fail(e); }
}
