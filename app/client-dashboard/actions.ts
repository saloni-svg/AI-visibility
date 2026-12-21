"use server";

import { writeLog } from "@/lib/activity";
import { authClient } from "@/lib/auth";
import { currentProfile } from "@/lib/users";

// Client dashboard: a client changes their own password.
export async function changeClientPassword(password: string): Promise<{ ok: true } | { error: string }> {
  try {
    const me = await currentProfile();
    if (!me) throw new Error("Your session ended. Sign in again.");
    if (typeof password !== "string" || password.length < 8) throw new Error("Use a password of at least 8 characters.");
    const { error } = await (await authClient()).auth.updateUser({ password });
    if (error) throw new Error(error.message);
    await writeLog({ id: me.id, email: me.email }, "changePassword", {}).catch(() => null);
    return { ok: true };
  } catch (e) {
    return { error: (e as Error).message || "Something went wrong." };
  }
}
