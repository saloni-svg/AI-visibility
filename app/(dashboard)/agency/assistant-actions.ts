"use server";

import { askAssistant, type ChatTurn } from "@/lib/agency-assistant";
import { currentProfile } from "@/lib/users";

export async function askAgencyAssistant(history: ChatTurn[]): Promise<{ ok: true; answer: string } | { error: string }> {
  try {
    const me = await currentProfile();
    if (!me) throw new Error("Your session ended. Log in again.");
    return { ok: true, answer: await askAssistant(me, history) };
  } catch (e) {
    return { error: (e as Error).message || "Something went wrong." };
  }
}
