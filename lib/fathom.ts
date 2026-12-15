import { requireEnv } from "./env";
import { db } from "./supabase";
import type { Profile } from "./users";
import type { FathomMeeting, SharedMeeting, TranscriptLine } from "./fathom-shared";

// Fathom (meeting recorder). Each person connects their own Fathom account with OAuth (Agency ›
// Meetings) and sees the meetings Fathom lets them see: ones they recorded or that were shared with
// them in Fathom. They can share a meeting with account managers; sharing saves a copy of its
// summary and transcript, so the account manager can read it without a Fathom login.
// Setup: register an OAuth app at fathom.video/marketplace_applications/new with redirect URI
// <app>/fathom/callback, then set FATHOM_CLIENT_ID and FATHOM_CLIENT_SECRET.

const API = "https://api.fathom.ai/external/v1";
const AUTH = "https://fathom.video/external/v1/oauth2/authorize";
const TOKEN_URLS = ["https://fathom.video/external/v1/oauth2/token", "https://api.fathom.ai/external/v1/oauth2/token"];

export const hasFathom = () => !!(process.env.FATHOM_CLIENT_ID && process.env.FATHOM_CLIENT_SECRET);
export const fathomRedirect = (origin: string) => process.env.FATHOM_REDIRECT_URI || `${origin}/fathom/callback`;
const MISSING = "Run supabase/migrations/0036_fathom.sql in the Supabase SQL editor first.";
const missingTable = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache/i.test(e.message ?? ""));

export function fathomAuthUrl(state: string, redirect: string) {
  const u = new URL(AUTH);
  u.search = new URLSearchParams({ client_id: requireEnv("FATHOM_CLIENT_ID"), redirect_uri: redirect, scope: "public_api", state, response_type: "code" }).toString();
  return u.toString();
}

type Tokens = { access_token: string; refresh_token: string; expires_in?: number };
async function tokenRequest(params: Record<string, string>): Promise<Tokens> {
  const body = new URLSearchParams({ client_id: requireEnv("FATHOM_CLIENT_ID"), client_secret: requireEnv("FATHOM_CLIENT_SECRET"), ...params });
  let last = "";
  for (const url of TOKEN_URLS) {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (!res) { last = "Fathom didn't answer"; continue; }
    const data: any = await res.json().catch(() => ({}));
    if (res.ok && data.access_token) return data as Tokens;
    last = data.error_description ?? data.error ?? `HTTP ${res.status}`;
    if (res.status !== 404) break; // only try the other address when this one doesn't exist
  }
  throw new Error(`Fathom sign-in failed: ${last}`);
}
const expiry = (t: Tokens) => new Date(Date.now() + Math.max(60, (t.expires_in ?? 3600) - 300) * 1000).toISOString();

export async function saveFathomConnection(userId: string, code: string, redirect: string) {
  const t = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirect });
  const { error } = await db().from("fathom_connections").upsert({
    user_id: userId, access_token: t.access_token, refresh_token: t.refresh_token, expires_at: expiry(t),
    connected_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  });
  if (missingTable(error)) throw new Error(MISSING);
  if (error) throw error;
}

type Conn = { user_id: string; access_token: string | null; refresh_token: string; expires_at: string | null; connected_at: string };

// null: not connected. "missing": the table isn't there yet (migration 0036 not run).
export async function fathomStatus(userId: string): Promise<{ connected: boolean; since: string | null } | "missing"> {
  const { data, error } = await db().from("fathom_connections").select("connected_at").eq("user_id", userId).maybeSingle();
  if (missingTable(error)) return "missing";
  return { connected: !!data, since: data?.connected_at ?? null };
}

export async function disconnectFathom(userId: string) {
  await db().from("fathom_connections").delete().eq("user_id", userId);
}

// A Fathom refresh token works once, so two calls refreshing at the same moment would lock the
// person out: one refresh at a time per person (within this server).
const refreshing = new Map<string, Promise<string>>();
async function accessToken(userId: string): Promise<string> {
  const { data } = await db().from("fathom_connections").select("*").eq("user_id", userId).maybeSingle();
  const c = data as Conn | null;
  if (!c) throw new Error("Connect your Fathom account first.");
  if (c.access_token && c.expires_at && new Date(c.expires_at).getTime() > Date.now()) return c.access_token;
  const busy = refreshing.get(userId);
  if (busy) return busy;
  const run = (async () => {
    const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: c.refresh_token }).catch((e) => {
      throw new Error(`${(e as Error).message}. Click Disconnect, then Connect Fathom again.`);
    });
    await db().from("fathom_connections").update({
      access_token: t.access_token, refresh_token: t.refresh_token || c.refresh_token, expires_at: expiry(t), updated_at: new Date().toISOString(),
    }).eq("user_id", userId);
    return t.access_token;
  })().finally(() => refreshing.delete(userId));
  refreshing.set(userId, run);
  return run;
}

async function fathom(userId: string, path: string): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${await accessToken(userId)}` }, signal: AbortSignal.timeout(30_000) });
    if (res.status === 429 && attempt < 2) {
      await new Promise((r) => setTimeout(r, Math.min(10, Number(res.headers.get("retry-after")) || 3) * 1000));
      continue;
    }
    const data: any = await res.json().catch(() => ({}));
    if (res.status === 401) {
      await db().from("fathom_connections").update({ expires_at: new Date(0).toISOString() }).eq("user_id", userId); // refresh next time
      throw new Error("Fathom asked to sign in again. Reload the page; if it still fails, click Disconnect and Connect Fathom again.");
    }
    if (res.status === 429) throw new Error("Fathom is busy (too many requests). Wait a minute and try again.");
    if (!res.ok) throw new Error(`Fathom: ${data?.message ?? data?.error ?? `HTTP ${res.status}`}`);
    return data;
  }
}

const iso = (v: unknown) => (typeof v === "string" && v ? v : null);

export async function listFathomMeetings(userId: string, cursor: string | null): Promise<{ meetings: FathomMeeting[]; next: string | null }> {
  const q = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  const data = await fathom(userId, `/meetings${q}`);
  const items: any[] = Array.isArray(data?.items) ? data.items : [];
  const ids = items.map((m) => Number(m.recording_id)).filter(Number.isFinite);
  const { data: shared } = ids.length
    ? await db().from("fathom_meetings").select("recording_id, shared_with").eq("owner_id", userId).in("recording_id", ids)
    : { data: [] };
  const sharedMap = new Map((shared ?? []).map((s) => [Number(s.recording_id), (s.shared_with as string[]) ?? []]));
  const meetings = items.map((m): FathomMeeting => ({
    recording_id: Number(m.recording_id),
    title: String(m.title || m.meeting_title || "Untitled meeting").slice(0, 300),
    started_at: iso(m.recording_start_time) ?? iso(m.scheduled_start_time) ?? iso(m.created_at),
    ended_at: iso(m.recording_end_time) ?? iso(m.scheduled_end_time),
    invitees: (Array.isArray(m.calendar_invitees) ? m.calendar_invitees : []).map((i: any) => ({ name: String(i.name || i.email || "").slice(0, 120), email: i.email ?? null, external: !!i.is_external })).slice(0, 50),
    recorded_by: m.recorded_by?.name ?? m.recorded_by?.email ?? null,
    url: iso(m.share_url) ?? iso(m.url),
    shared_with: sharedMap.get(Number(m.recording_id)) ?? [],
  }));
  return { meetings, next: data?.next_cursor ?? null };
}

const transcriptOf = (data: any): TranscriptLine[] =>
  (Array.isArray(data?.transcript) ? data.transcript : []).map((t: any) => ({
    speaker: String(t.speaker?.display_name || t.speaker?.matched_calendar_invitee_email || "Speaker"),
    text: String(t.text ?? ""),
    time: String(t.timestamp ?? ""),
  }));

// Summary and transcript straight from Fathom (only works for meetings this person can see there).
export async function fathomRecording(userId: string, recordingId: number) {
  if (!Number.isSafeInteger(recordingId) || recordingId <= 0) throw new Error("Unknown meeting.");
  const [s, t] = await Promise.all([
    fathom(userId, `/recordings/${recordingId}/summary`),
    fathom(userId, `/recordings/${recordingId}/transcript`),
  ]);
  return { summary: (s?.summary?.markdown_formatted as string | null) ?? null, transcript: transcriptOf(t) };
}

// Account managers someone can share a meeting with (not themselves).
export async function accountManagers(excludeId?: string) {
  const { data } = await db().from("profiles").select("id, email, full_name").eq("role", "account_manager").order("full_name");
  return (data ?? []).filter((p) => p.id !== excludeId).map((p) => ({ id: p.id as string, name: (p.full_name as string)?.trim() || String(p.email).split("@")[0] }));
}

// Shares (or re-shares) a meeting with the chosen account managers, saving its summary and
// transcript as they are now. No one chosen: stops sharing and removes the saved copy.
export async function shareFathomMeeting(me: Profile, meeting: Omit<FathomMeeting, "shared_with">, to: string[]) {
  const allowed = new Set((await accountManagers(me.id)).map((a) => a.id));
  const ids = [...new Set(to)].filter((id) => allowed.has(id));
  if (to.length && !ids.length) throw new Error("Choose an account manager.");
  if (!ids.length) {
    const { error } = await db().from("fathom_meetings").delete().eq("owner_id", me.id).eq("recording_id", meeting.recording_id);
    if (missingTable(error)) throw new Error(MISSING);
    return [];
  }
  const rec = await fathomRecording(me.id, meeting.recording_id); // also proves this person can see the meeting
  const { error } = await db().from("fathom_meetings").upsert({
    owner_id: me.id, recording_id: meeting.recording_id,
    title: String(meeting.title || "Untitled meeting").slice(0, 300),
    started_at: meeting.started_at, ended_at: meeting.ended_at,
    invitees: (meeting.invitees ?? []).slice(0, 50), fathom_url: meeting.url && /^https:\/\//.test(meeting.url) ? meeting.url : null,
    summary: rec.summary, transcript: rec.transcript, shared_with: ids, shared_at: new Date().toISOString(),
  }, { onConflict: "owner_id,recording_id" });
  if (missingTable(error)) throw new Error(MISSING);
  if (error) throw error;
  return ids;
}

const LIST_COLS = "id, owner_id, recording_id, title, started_at, ended_at, invitees, fathom_url, shared_with, shared_at";

// Meetings shared with this person (newest first), with who shared them.
export async function sharedWithMe(me: Profile): Promise<SharedMeeting[]> {
  const { data, error } = await db().from("fathom_meetings").select(LIST_COLS).contains("shared_with", [me.id]).order("shared_at", { ascending: false }).limit(300);
  if (error) return [];
  const owners = [...new Set((data ?? []).map((m) => m.owner_id as string))];
  const { data: people } = owners.length ? await db().from("profiles").select("id, email, full_name").in("id", owners) : { data: [] };
  const name = new Map((people ?? []).map((p) => [p.id, (p.full_name as string)?.trim() || String(p.email).split("@")[0]]));
  return (data ?? []).map((m) => ({ ...(m as Omit<SharedMeeting, "shared_by">), shared_by: name.get(m.owner_id) ?? "Someone" }));
}

// The saved summary and transcript of a shared meeting: for the people it was shared with and the
// person who shared it.
export async function sharedMeetingDetail(me: Profile, id: string) {
  const { data } = await db().from("fathom_meetings").select("owner_id, shared_with, summary, transcript").eq("id", id).maybeSingle();
  if (!data || (data.owner_id !== me.id && !((data.shared_with as string[]) ?? []).includes(me.id))) throw new Error("This meeting isn't shared with you.");
  return { summary: (data.summary as string | null) ?? null, transcript: (data.transcript as TranscriptLine[]) ?? [] };
}
