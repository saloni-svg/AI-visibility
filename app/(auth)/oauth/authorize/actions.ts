"use server";

import { redirect } from "next/navigation";
import { writeLog } from "@/lib/activity";
import { currentUser } from "@/lib/auth";
import { allowedRedirect, CODE_TTL, open, seal, type Client } from "@/lib/mcp/oauth";

// "Allow" or "Cancel" on the Claude connector page: back to Claude with a one-time code, or a refusal.
export async function decide(form: FormData) {
  const clientId = String(form.get("client_id") ?? "");
  const redirectUri = String(form.get("redirect_uri") ?? "");
  const state = String(form.get("state") ?? "");
  const challenge = String(form.get("code_challenge") ?? "");
  const client = open<Client>("client", clientId);
  if (!client || !client.redirect_uris.includes(redirectUri) || !allowedRedirect(redirectUri)) throw new Error("This connection request isn't valid. Start again from Claude.");

  const back = new URL(redirectUri);
  if (state) back.searchParams.set("state", state);
  if (form.get("decision") !== "allow") {
    back.searchParams.set("error", "access_denied");
    redirect(back.toString());
  }
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!challenge) throw new Error("This connection request is missing its security check (PKCE). Start again from Claude.");
  back.searchParams.set("code", seal("code", { uid: user.id, cid: clientId, ru: redirectUri, cc: challenge, scope: "ryzeiq" }, CODE_TTL));
  await writeLog({ id: user.id, email: user.email ?? null }, "connectClaude", { app: client.name }, { label: "Connected Claude" });
  redirect(back.toString());
}
