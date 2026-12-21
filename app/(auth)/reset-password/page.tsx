import Link from "next/link";
import { ResetPasswordForm } from "../../components/PasswordReset";

export const metadata = { title: "Set a new password · RyzeIQ" };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  if (!token) {
    return (
      <div className="auth-card">
        <h1>Link not complete</h1>
        <p className="auth-lead">Open the link from your email again, or ask for a new one.</p>
        <p className="auth-switch"><Link href="/forgot-password">Ask for a new link</Link></p>
      </div>
    );
  }
  return <ResetPasswordForm token={token} />;
}
