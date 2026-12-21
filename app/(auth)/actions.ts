"use server";

import { redirect } from "next/navigation";
import { authClient, safeNext } from "@/lib/auth";
import { writeLog } from "@/lib/activity";
import { db } from "@/lib/supabase";
import { appUrl, escapeHtml, sendEmail } from "@/lib/email";

export type AuthState = { error?: string; message?: string; email?: string } | undefined;

// Supabase's own messages are fine to show, except a network failure.
const friendly = (message: string) =>
  /fetch failed|failed to fetch|ENOTFOUND|ECONNREFUSED/i.test(message)
    ? "Couldn't reach Supabase. Check SUPABASE_URL in .env and your internet connection."
    : message;

const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export async function signIn(_prev: AuthState, form: FormData): Promise<AuthState> {
  const email = field(form, "email");
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { error: "Enter your email and password.", email };

  const supabase = await authClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    await writeLog({ id: null, email: email.toLowerCase() }, "signInFailed", { email }, { status: "error", error: error.message });
    return { error: friendly(error.message), email };
  }
  await writeLog({ id: data.user.id, email: data.user.email ?? email }, "signIn", { email });
  // No page asked for: the person's start page (/start, see proxy.ts).
  redirect(form.get("next") ? safeNext(form.get("next")) : "/start");
}

export async function signUp(_prev: AuthState, form: FormData): Promise<AuthState> {
  // Accounts are created by the owner (Profile → Users), so sign-up is closed.
  return { error: "Accounts are created by the owner. Ask them to add you.", email: field(form, "email") };
}

export async function signOut() {
  const supabase = await authClient();
  const { data } = await supabase.auth.getUser();
  if (data.user) await writeLog({ id: data.user.id, email: data.user.email ?? null }, "signOut", {});
  await supabase.auth.signOut();
  redirect("/login");
}

// Forgot password: emails a one-time link to /reset-password. The answer is the same whether or
// not the email has an account, so nobody can use this to find out who has one.
export async function requestPasswordReset(_prev: AuthState, form: FormData): Promise<AuthState> {
  const email = field(form, "email").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter your email address.", email };
  const done = { message: `If ${email} has a RyzeIQ account, we've emailed it a link to set a new password. The link works once and expires in 1 hour. Check your spam folder if you don't see it.` };
  const recent = resetAsks.get(email);
  if (recent && Date.now() - recent < 60_000) return done; // one email a minute per address
  resetAsks.set(email, Date.now());
  if (resetAsks.size > 1000) resetAsks.clear();
  const { data, error } = await db().auth.admin.generateLink({ type: "recovery", email });
  if (error || !data?.properties?.hashed_token) {
    await writeLog({ id: null, email }, "passwordResetAsked", { email }, { status: "error", error: error?.message ?? "No account" });
    return done;
  }
  const link = `${appUrl()}/reset-password?token=${encodeURIComponent(data.properties.hashed_token)}`;
  const sent = await sendEmail({
    to: email,
    subject: "Set a new RyzeIQ password",
    text: `Someone asked to reset the password for ${email} on RyzeIQ.\n\nSet a new password here (works once, expires in 1 hour):\n${link}\n\nIf it wasn't you, ignore this email: your password stays the same.`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1b1d22;line-height:1.5"><p>Someone asked to reset the password for <b>${escapeHtml(email)}</b> on RyzeIQ.</p><p><a href="${link}" style="display:inline-block;background:#ec7542;color:#fff;text-decoration:none;padding:11px 20px;border-radius:9px;font-weight:600">Set a new password</a></p><p style="color:#5b6170;font-size:13px">The link works once and expires in 1 hour. If it wasn't you, ignore this email: your password stays the same.</p></div>`,
  });
  await writeLog({ id: data.user?.id ?? null, email }, "passwordResetAsked", { email }, sent.sent ? {} : { status: "error", error: sent.error });
  if (!sent.sent) return { error: "We couldn't send the email just now. Try again in a few minutes, or ask DigitalRYZE to reset it for you.", email };
  return done;
}
const resetAsks = new Map<string, number>();

// The link from that email: checks it, signs the person in and saves the new password.
export async function resetPassword(_prev: AuthState, form: FormData): Promise<AuthState> {
  const token = String(form.get("token") ?? "");
  const password = String(form.get("password") ?? "");
  if (password.length < 8) return { error: "Use a password of at least 8 characters." };
  if (password !== String(form.get("confirm") ?? "")) return { error: "The two passwords don't match." };
  const supabase = await authClient();
  const { data, error } = await supabase.auth.verifyOtp({ type: "recovery", token_hash: token });
  if (error || !data.user) return { error: "This link has expired or was already used. Ask for a new one from the sign-in page." };
  const { error: e2 } = await supabase.auth.updateUser({ password });
  if (e2) return { error: friendly(e2.message) };
  await writeLog({ id: data.user.id, email: data.user.email ?? null }, "passwordReset", {});
  redirect("/start");
}
