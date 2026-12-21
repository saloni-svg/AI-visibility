"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { requestPasswordReset, resetPassword, type AuthState } from "../(auth)/actions";
import Icon from "./Icon";

// Forgot password: ask for a reset link by email.
export function ForgotPasswordForm() {
  const [state, action, pending] = useActionState<AuthState, FormData>(requestPasswordReset, undefined);
  return (
    <div className="auth-card">
      <h1>Forgot your password?</h1>
      <p className="auth-lead">Enter your email and we&apos;ll send you a link to set a new one.</p>
      {state?.message ? (
        <div className="auth-message" role="status">
          <span className="check"><Icon name="mail" size={16} /></span>
          <p>{state.message}</p>
        </div>
      ) : (
        <form action={action} className="auth-form">
          <label className="field">
            <span>Email</span>
            <span className="input-wrap">
              <Icon name="mail" size={17} />
              <input name="email" type="email" autoComplete="email" placeholder="you@company.com" defaultValue={state?.email} key={state?.email} required autoFocus />
            </span>
          </label>
          {state?.error && <p className="auth-error" role="alert"><Icon name="alert" size={16} />{state.error}</p>}
          <button type="submit" className="btn-primary" disabled={pending}>{pending ? "Please wait…" : "Email me a link"}</button>
        </form>
      )}
      <p className="auth-switch"><Link href="/login">Back to sign in</Link></p>
    </div>
  );
}

// The page the email links to: choose a new password, then you're signed in.
export function ResetPasswordForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<AuthState, FormData>(resetPassword, undefined);
  const [show, setShow] = useState(false);
  const type = show ? "text" : "password";
  return (
    <div className="auth-card">
      <h1>Set a new password</h1>
      <p className="auth-lead">Choose a password of at least 8 characters. You&apos;ll be signed in straight after.</p>
      <form action={action} className="auth-form">
        <input type="hidden" name="token" value={token} />
        <label className="field">
          <span>New password</span>
          <span className="input-wrap">
            <Icon name="lock" size={17} />
            <input name="password" type={type} autoComplete="new-password" placeholder="At least 8 characters" minLength={8} required autoFocus />
            <button type="button" className="reveal" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide password" : "Show password"}>
              <Icon name={show ? "eyeOff" : "eye"} size={17} />
            </button>
          </span>
        </label>
        <label className="field">
          <span>Confirm password</span>
          <span className="input-wrap">
            <Icon name="lock" size={17} />
            <input name="confirm" type={type} autoComplete="new-password" placeholder="Type it again" minLength={8} required />
          </span>
        </label>
        {state?.error && <p className="auth-error" role="alert"><Icon name="alert" size={16} />{state.error}</p>}
        <button type="submit" className="btn-primary" disabled={pending}>{pending ? "Saving…" : "Save new password"}</button>
      </form>
      <p className="auth-switch"><Link href="/forgot-password">Ask for a new link</Link></p>
    </div>
  );
}
