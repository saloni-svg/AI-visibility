import { requireEnv } from "./env";
import { db } from "./supabase";
import type { Profile } from "./users";
import type { FathomMeeting, SharedMeeting, TranscriptLine } from "./fathom-shared";

// Fathom (meeting recorder). Owners and account managers connect their own Fathom account with OAuth
// (Agency › Meetings). An account manager sees only their own meetings; the owner sees everyone's
// (their own and every connected account manager's) and can filter by who took the meeting.
// A meeting can be shared with any team member; sharing saves a copy of its summary and transcript,
// which those people read in Agency › Meeting details (no Fathom login needed).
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
  // Meetings deleted from RyzeIQ (Meetings › Delete) are left out.
  const all: any[] = Array.isArray(data?.items) ? data.items : [];
  const allIds = all.map((m) => Number(m.recording_id)).filter(Number.isFinite);
  const { data: gone } = allIds.length ? await db().from("fathom_hidden").select("recording_id").eq("owner_id", userId).in("recording_id", allIds) : { data: [] };
  const hidden = new Set((gone ?? []).map((g) => Number(g.recording_id)));
  const items = all.filter((m) => !hidden.has(Number(m.recording_id)));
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
    owner_id: userId,
    owner_name: "",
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

export const canUseMeetings = (me: Pick<Profile, "role">) => me.role === "owner" || me.role === "account_manager";
const isOwner = (me: Pick<Profile, "role">) => me.role === "owner";
const nameOf = (p: { full_name?: string | null; email: string }) => p.full_name?.trim() || String(p.email).split("@")[0];

// Everyone a meeting can be shared with (the whole team), with their role.
export async function teamToShareWith() {
  const { data } = await db().from("profiles").select("id, email, full_name, role").neq("role", "client").order("full_name");
  return (data ?? []).map((p) => ({ id: p.id as string, name: nameOf(p as { full_name: string | null; email: string }), role: p.role as string }));
}

// People whose meetings this person may open: an account manager only themselves; the owner every
// owner and account manager who connected Fathom.
export async function meetingPeople(me: Profile): Promise<{ id: string; name: string; role: string; connected: boolean }[]> {
  if (!canUseMeetings(me)) return [];
  if (!isOwner(me)) return [{ id: me.id, name: nameOf(me), role: me.role, connected: true }];
  const [{ data: people }, { data: conns }] = await Promise.all([
    db().from("profiles").select("id, email, full_name, role").in("role", ["owner", "account_manager"]),
    db().from("fathom_connections").select("user_id"),
  ]);
  const on = new Set((conns ?? []).map((c) => c.user_id as string));
  return (people ?? []).map((p) => ({ id: p.id as string, name: nameOf(p as { full_name: string | null; email: string }), role: p.role as string, connected: on.has(p.id as string) }))
    .sort((a, b) => Number(b.id === me.id) - Number(a.id === me.id) || a.name.localeCompare(b.name));
}

// Checks that `me` may open the meetings of `of` (their Fathom account).
async function mayOpen(me: Profile, of: string) {
  if (!canUseMeetings(me)) throw new Error("Only the owner and account managers can open Meetings.");
  if (of === me.id) return;
  if (!isOwner(me) || !(await meetingPeople(me)).some((p) => p.id === of && p.connected)) throw new Error("You can only open your own meetings.");
}

// Meetings of several people at once (the owner's "Everyone" view), newest first. cursors: where each
// person's list continues (only those people are loaded); none: the first page of each.
export async function listMeetingsFor(me: Profile, ids: string[], cursors: Record<string, string> | null) {
  const people = await meetingPeople(me);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const want = (cursors ? Object.keys(cursors) : ids).filter((id) => people.some((p) => p.id === id && p.connected));
  const next: Record<string, string> = {};
  const errors: string[] = [];
  const lists = await Promise.all(want.map(async (id) => {
    try {
      const r = await listFathomMeetings(id, cursors?.[id] ?? null);
      if (r.next) next[id] = r.next;
      return r.meetings.map((m) => ({ ...m, owner_id: id, owner_name: names.get(id) ?? "" }));
    } catch (e) {
      errors.push(`${names.get(id) ?? "Someone"}: ${(e as Error).message}`);
      return [];
    }
  }));
  const meetings = lists.flat().sort((a, b) => (b.started_at ?? "").localeCompare(a.started_at ?? ""));
  return { meetings, next: Object.keys(next).length ? next : null, errors };
}

// A meeting's summary and transcript, live from the Fathom account of the person who took it.
export async function meetingRecording(me: Profile, of: string, recordingId: number) {
  await mayOpen(me, of);
  return fathomRecording(of, recordingId);
}

// Shares (or re-shares) a meeting with the chosen team members, saving its summary and transcript as
// they are now. No one chosen: stops sharing and removes the saved copy. `of`: whose Fathom meeting it
// is (the person themselves, or anyone's for the owner).
export async function shareFathomMeeting(me: Profile, of: string, meeting: Omit<FathomMeeting, "shared_with" | "owner_id" | "owner_name">, to: string[]) {
  await mayOpen(me, of);
  const allowed = new Set((await teamToShareWith()).map((a) => a.id).filter((id) => id !== of));
  const ids = [...new Set(to)].filter((id) => allowed.has(id));
  if (to.length && !ids.length) throw new Error("Choose who to share it with.");
  if (!ids.length) {
    const { error } = await db().from("fathom_meetings").delete().eq("owner_id", of).eq("recording_id", meeting.recording_id);
    if (missingTable(error)) throw new Error(MISSING);
    return [];
  }
  const rec = await fathomRecording(of, meeting.recording_id); // also proves the meeting is in that Fathom account
  const { error } = await db().from("fathom_meetings").upsert({
    owner_id: of, recording_id: meeting.recording_id,
    title: String(meeting.title || "Untitled meeting").slice(0, 300),
    started_at: meeting.started_at, ended_at: meeting.ended_at,
    invitees: (meeting.invitees ?? []).slice(0, 50), fathom_url: meeting.url && /^https:\/\//.test(meeting.url) ? meeting.url : null,
    summary: rec.summary, transcript: rec.transcript, shared_with: ids, shared_at: new Date().toISOString(),
  }, { onConflict: "owner_id,recording_id" });
  if (missingTable(error)) throw new Error(MISSING);
  if (error) throw error;
  return ids;
}

// Shares a meeting that was shared with me with more people. Only adds: the people it was already
// shared with stay. (The person who took it and the owner can change the list from their own view.)
export async function addPeopleToShared(me: Profile, id: string, to: string[]) {
  const { data } = await db().from("fathom_meetings").select("owner_id, shared_with").eq("id", id).maybeSingle();
  const current = ((data?.shared_with as string[]) ?? []);
  if (!data || (!current.includes(me.id) && data.owner_id !== me.id && !isOwner(me))) throw new Error("This meeting isn't shared with you.");
  const allowed = new Set((await teamToShareWith()).map((a) => a.id).filter((x) => x !== data.owner_id));
  const add = [...new Set(to)].filter((x) => allowed.has(x) && !current.includes(x));
  if (!add.length) throw new Error("Choose who to share it with.");
  const shared_with = [...current, ...add];
  const { error } = await db().from("fathom_meetings").update({ shared_with }).eq("id", id);
  if (error) throw error;
  return shared_with;
}

// Deletes a meeting from RyzeIQ: it no longer shows in Meetings for anyone, and its shared copy
// (summary and transcript) is removed. The recording itself stays in Fathom.
export async function hideFathomMeeting(me: Profile, of: string, recordingId: number) {
  await mayOpen(me, of);
  if (!Number.isSafeInteger(recordingId) || recordingId <= 0) throw new Error("Unknown meeting.");
  const { error } = await db().from("fathom_hidden").upsert({ owner_id: of, recording_id: recordingId, hidden_by: me.id });
  if (missingTable(error)) throw new Error("Run supabase/migrations/0037_fathom_hidden.sql in the Supabase SQL editor first.");
  if (error) throw error;
  await db().from("fathom_meetings").delete().eq("owner_id", of).eq("recording_id", recordingId);
}

const LIST_COLS = "id, owner_id, recording_id, title, started_at, ended_at, invitees, fathom_url, shared_with, shared_at";

// Meetings shared with this person (newest first), with who shared them.
export async function sharedWithMe(me: Profile): Promise<SharedMeeting[]> {
  const { data, error } = await db().from("fathom_meetings").select(LIST_COLS).contains("shared_with", [me.id]).order("shared_at", { ascending: false }).limit(300);
  if (error) return [];
  const owners = [...new Set((data ?? []).map((m) => m.owner_id as string))];
  const { data: people } = owners.length ? await db().from("profiles").select("id, email, full_name").in("id", owners) : { data: [] };
  const name = new Map((people ?? []).map((p) => [p.id, nameOf(p as { full_name: string | null; email: string })]));
  return (data ?? []).map((m) => ({ ...(m as Omit<SharedMeeting, "shared_by">), shared_by: name.get(m.owner_id) ?? "Someone" }));
}

// The saved summary and transcript of a shared meeting: for the people it was shared with and the
// person who shared it.
export async function sharedMeetingDetail(me: Profile, id: string) {
  const { data } = await db().from("fathom_meetings").select("owner_id, shared_with, summary, transcript").eq("id", id).maybeSingle();
  if (!data || (data.owner_id !== me.id && !isOwner(me) && !((data.shared_with as string[]) ?? []).includes(me.id))) throw new Error("This meeting isn't shared with you.");
  return { summary: (data.summary as string | null) ?? null, transcript: (data.transcript as TranscriptLine[]) ?? [] };
}
