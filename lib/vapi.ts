import "server-only";
import type { Profile } from "./users";
import { db } from "./supabase";
import type { VoiceCall, VoiceCallDetail, VoiceOption, VoicePeriod } from "./vapi-shared";

// AI voice agent: DigitalRYZE's Vapi account (https://docs.vapi.ai/api-reference), connected once by an
// owner or admin with the private API key. Calls, recordings and transcripts are read live from Vapi.
const API = "https://api.vapi.ai";
const MISSING = /vapi_connection|does not exist|schema cache/;

export const canUseVoice = (me: Pick<Profile, "role">) => me.role === "owner" || me.role === "admin" || me.role === "account_manager";
export const canConnectVoice = (me: Pick<Profile, "role">) => me.role === "owner" || me.role === "admin";
const need = (ok: boolean, m: string) => { if (!ok) throw new Error(m); };

export async function vapiStatus(): Promise<"missing" | { connected: boolean; at: string | null; by: string | null }> {
  const { data, error } = await db().from("vapi_connection").select("connected_at, profiles(full_name, email)").eq("id", 1).maybeSingle();
  if (error) return MISSING.test(error.message) ? "missing" : { connected: false, at: null, by: null };
  const p = (data?.profiles ?? null) as { full_name: string | null; email: string } | null;
  return { connected: !!data, at: data?.connected_at ?? null, by: p ? p.full_name || p.email : null };
}

async function key(): Promise<string> {
  const { data } = await db().from("vapi_connection").select("api_key").eq("id", 1).maybeSingle();
  if (!data?.api_key) throw new Error("Vapi isn't connected yet.");
  return data.api_key as string;
}

async function vapi<T>(path: string, k?: string): Promise<T> {
  const token = k ?? (await key());
  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    if (res.status === 429) { await new Promise((r) => setTimeout(r, 800 * (i + 1))); continue; }
    if (res.status === 401 || res.status === 403) throw new Error("Vapi didn't accept the API key. Reconnect with your Private API key from Vapi › Organization › API Keys.");
    if (!res.ok) throw new Error(`Vapi: ${(await res.text()).slice(0, 160) || res.status}`);
    return (await res.json()) as T;
  }
  throw new Error("Vapi is busy. Try again in a minute.");
}

export async function connectVapi(me: Profile, apiKey: string) {
  need(canConnectVoice(me), "Only owners and admins can connect Vapi.");
  const k = apiKey.trim();
  need(/^[A-Za-z0-9-]{20,}$/.test(k), "Paste the Private API key from Vapi (Organization › API Keys).");
  await vapi("/assistant?limit=1", k).catch((e: Error) => { throw new Error(/accept/.test(e.message) ? "That key didn't work. Use the Private key (not the Public key) from Vapi › Organization › API Keys." : e.message); });
  const { error } = await db().from("vapi_connection").upsert({ id: 1, api_key: k, connected_by: me.id, connected_at: new Date().toISOString() });
  if (error) throw new Error(MISSING.test(error.message) ? "Run supabase/migrations/0039_vapi.sql in Supabase first." : error.message);
}

export async function disconnectVapi(me: Profile) {
  need(canConnectVoice(me), "Only owners and admins can disconnect Vapi.");
  await db().from("vapi_connection").delete().eq("id", 1);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const kind = (t: string | undefined): VoiceCall["type"] => (t === "outboundPhoneCall" ? "outbound" : t === "webCall" ? "web" : "inbound");
const slim = (c: any): VoiceCall => {
  const start = c.startedAt ? Date.parse(c.startedAt) : NaN, end = c.endedAt ? Date.parse(c.endedAt) : NaN;
  const success = c.analysis?.successEvaluation;
  return {
    id: c.id, type: kind(c.type), at: c.startedAt ?? c.createdAt, seconds: Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, Math.round((end - start) / 1000)) : 0,
    cost: typeof c.cost === "number" ? c.cost : null, caller: c.customer?.number ?? null, callerName: c.customer?.name ?? null,
    assistantId: c.assistantId ?? null, phoneNumberId: c.phoneNumberId ?? null, endedReason: c.endedReason ?? null, status: c.status ?? "",
    success: success == null || success === "" ? null : String(success), summary: c.analysis?.summary ?? c.summary ?? null,
  };
};

const DAYS: Record<VoicePeriod, number> = { d1: 1, d7: 7, d14: 14 };

// Calls in the period, newest first (Vapi sends up to 1,000 a request: read back in pages, up to 5,000).
export async function vapiCalls(me: Profile, period: VoicePeriod): Promise<VoiceCall[]> {
  need(canUseVoice(me), "You can't open the AI voice agent.");
  // Just under the plan's window, so Vapi never refuses the start date.
  const days = Math.min(DAYS[period], 13.95);
  let from: string | null = new Date(Date.now() - days * 86_400_000).toISOString();
  const out: VoiceCall[] = [];
  let before: string | null = null;
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ limit: "1000" });
    if (from) q.set("createdAtGt", from);
    if (before) q.set("createdAtLt", before);
    let rows: any[];
    try { rows = await vapi<any[]>(`/call?${q}`); } catch (e) {
      // Plan keeps fewer days than asked for: show what it keeps.
      if (!/retention window|subscription plan/i.test((e as Error).message) || page > 0 || !from) throw e;
      from = new Date(Date.now() - 6.95 * 86_400_000).toISOString(); q.set("createdAtGt", from);
      rows = await vapi<any[]>(`/call?${q}`);
    }
    out.push(...rows.map(slim));
    if (rows.length < 1000) break;
    before = rows[rows.length - 1].createdAt;
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

export async function vapiOptions(): Promise<{ assistants: VoiceOption[]; numbers: VoiceOption[] }> {
  const [a, n] = await Promise.all([vapi<any[]>("/assistant?limit=1000").catch(() => []), vapi<any[]>("/phone-number?limit=1000").catch(() => [])]);
  return {
    assistants: a.map((x) => ({ id: x.id, name: x.name || "Unnamed assistant" })),
    numbers: n.map((x) => ({ id: x.id, name: [x.name, x.number].filter(Boolean).join(" · ") || "Phone number" })),
  };
}

export async function vapiCall(me: Profile, id: string): Promise<VoiceCallDetail> {
  need(canUseVoice(me), "You can't open the AI voice agent.");
  need(/^[A-Za-z0-9-]{8,}$/.test(id), "Unknown call.");
  const c = await vapi<any>(`/call/${id}`);
  const start = c.startedAt ? Date.parse(c.startedAt) : null;
  const msgs = (c.artifact?.messages ?? c.messages ?? []) as any[];
  const transcript = msgs.filter((m) => (m.role === "assistant" || m.role === "bot" || m.role === "user") && (m.message || m.content))
    .map((m) => ({ role: m.role === "user" ? "caller" as const : "assistant" as const, text: String(m.message ?? m.content), at: typeof m.secondsFromStart === "number" ? m.secondsFromStart : typeof m.time === "number" && start ? Math.max(0, (m.time - start) / 1000) : null }));
  const cb = c.costBreakdown && typeof c.costBreakdown === "object"
    ? Object.fromEntries(Object.entries(c.costBreakdown).filter(([k, v]) => typeof v === "number" && ["transport", "stt", "llm", "tts", "vapi"].includes(k)) as [string, number][]) : null;
  return { ...slim(c), recordingUrl: c.artifact?.recordingUrl ?? c.recordingUrl ?? null, transcript, transcriptText: c.artifact?.transcript ?? c.transcript ?? null, costBreakdown: cb };
}
