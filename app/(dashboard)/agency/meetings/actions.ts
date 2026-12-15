"use server";

import { revalidatePath } from "next/cache";
import { logAction } from "@/lib/activity";
import { disconnectFathom, fathomRecording, listFathomMeetings, shareFathomMeeting, sharedMeetingDetail } from "@/lib/fathom";
import type { FathomMeeting, TranscriptLine } from "@/lib/fathom-shared";
import { currentProfile } from "@/lib/users";

type Result<T = object> = ({ ok: true } & T) | { error: string };
type Detail = { summary: string | null; transcript: TranscriptLine[] };

async function me(action: string | null, detail?: unknown) {
  const profile = await currentProfile();
  if (!profile) throw new Error("Your session ended. Log in again.");
  if (action) await logAction({ id: profile.id, email: profile.email }, action, detail);
  return profile;
}
const fail = (e: unknown) => ({ error: (e as Error).message || "Something went wrong." });

export async function loadMyMeetings(cursor: string | null): Promise<Result<{ meetings: FathomMeeting[]; next: string | null }>> {
  try {
    const profile = await me(null);
    return { ok: true, ...(await listFathomMeetings(profile.id, cursor)) };
  } catch (e) {
    return fail(e);
  }
}

// A meeting from my own Fathom (live), or a saved shared one (by its RyzeIQ id).
export async function loadMeeting(ref: { recording_id: number } | { id: string }): Promise<Result<Detail>> {
  try {
    const profile = await me(null);
    const d = "id" in ref ? await sharedMeetingDetail(profile, ref.id) : await fathomRecording(profile.id, Number(ref.recording_id));
    return { ok: true, ...d };
  } catch (e) {
    return fail(e);
  }
}

export async function shareMeeting(meeting: Omit<FathomMeeting, "shared_with">, to: string[]): Promise<Result<{ shared_with: string[] }>> {
  try {
    const profile = await me(to.length ? "shareFathomMeeting" : "unshareFathomMeeting", { title: meeting.title });
    const shared_with = await shareFathomMeeting(profile, meeting, Array.isArray(to) ? to.map(String) : []);
    revalidatePath("/agency/meetings");
    return { ok: true, shared_with };
  } catch (e) {
    return fail(e);
  }
}

export async function disconnectMyFathom(): Promise<Result> {
  try {
    const profile = await me("disconnectFathom");
    await disconnectFathom(profile.id);
    revalidatePath("/agency/meetings");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
