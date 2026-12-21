"use server";

import { revalidatePath } from "next/cache";
import { logAction } from "@/lib/activity";
import { addPeopleToShared, canUseMeetings, disconnectFathom, hideFathomMeeting, listMeetingsFor, meetingRecording, shareFathomMeeting, sharedMeetingDetail } from "@/lib/fathom";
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

// Meetings of the chosen people (an account manager: always only their own). cursors: "Load more".
export async function loadMeetings(ids: string[], cursors: Record<string, string> | null): Promise<Result<{ meetings: FathomMeeting[]; next: Record<string, string> | null; errors: string[] }>> {
  try {
    const profile = await me(null);
    if (!canUseMeetings(profile)) throw new Error("Only the owner and account managers can open Meetings.");
    return { ok: true, ...(await listMeetingsFor(profile, Array.isArray(ids) ? ids.map(String) : [], cursors)) };
  } catch (e) {
    return fail(e);
  }
}

// A meeting live from Fathom (of: whose account), or a saved shared one (by its RyzeIQ id).
export async function loadMeeting(ref: { recording_id: number; of: string } | { id: string }): Promise<Result<Detail>> {
  try {
    const profile = await me(null);
    const d = "id" in ref ? await sharedMeetingDetail(profile, String(ref.id)) : await meetingRecording(profile, String(ref.of), Number(ref.recording_id));
    return { ok: true, ...d };
  } catch (e) {
    return fail(e);
  }
}

export async function shareMeeting(of: string, meeting: Omit<FathomMeeting, "shared_with" | "owner_id" | "owner_name">, to: string[]): Promise<Result<{ shared_with: string[] }>> {
  try {
    const profile = await me(to.length ? "shareFathomMeeting" : "unshareFathomMeeting", { title: meeting.title });
    const shared_with = await shareFathomMeeting(profile, String(of), meeting, Array.isArray(to) ? to.map(String) : []);
    revalidatePath("/agency/meetings");
    revalidatePath("/agency/meeting-details");
    return { ok: true, shared_with };
  } catch (e) {
    return fail(e);
  }
}

// Shares a meeting that was shared with me with more people.
export async function shareSavedMeeting(id: string, to: string[]): Promise<Result<{ shared_with: string[] }>> {
  try {
    const profile = await me("shareFathomMeeting", { id });
    const shared_with = await addPeopleToShared(profile, String(id), Array.isArray(to) ? to.map(String) : []);
    revalidatePath("/agency/meetings");
    revalidatePath("/agency/meeting-details");
    return { ok: true, shared_with };
  } catch (e) {
    return fail(e);
  }
}

// Meetings › Delete: removes the meeting from RyzeIQ (not from Fathom).
export async function deleteMeeting(of: string, recordingId: number, title: string): Promise<Result> {
  try {
    const profile = await me("deleteFathomMeeting", { title });
    await hideFathomMeeting(profile, String(of), Number(recordingId));
    revalidatePath("/agency/meetings");
    revalidatePath("/agency/meeting-details");
    return { ok: true };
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
