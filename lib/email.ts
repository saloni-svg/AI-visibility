import nodemailer from "nodemailer";

// Sends app emails (e.g. "a task was assigned to you"). Two ways, set in the environment:
//   Resend:  RESEND_API_KEY, MAIL_FROM ("RyzeIQ <tasks@digitalryze.com>", a domain verified in Resend)
//   SMTP:    SMTP_HOST, SMTP_PORT (465 or 587), SMTP_USER, SMTP_PASS, MAIL_FROM (optional: SMTP_USER)
//            works with Gmail / Google Workspace (an app password), Hostinger mail and others.
// Neither set: nothing is sent, and the caller is told so.

export type Mail = { to: string; subject: string; html: string; text: string; replyTo?: string | null; fromName?: string };

// MAIL_FROM with another display name ("DigitalRyze <tasks@digitalryze.com>"), same address.
const withName = (from: string, name?: string) => (name && from ? `${name} <${from.match(/<([^>]+)>/)?.[1] ?? from}>` : from);

export const emailReady = () => !!(process.env.RESEND_API_KEY || (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS));
export const appUrl = () => (process.env.APP_URL || "https://portal.digitalryze.com").replace(/\/$/, "");

export async function sendEmail(mail: Mail): Promise<{ sent: boolean; error?: string }> {
  const from = withName(process.env.MAIL_FROM || process.env.SMTP_USER || "", mail.fromName);
  try {
    if (process.env.RESEND_API_KEY) {
      if (!from) return { sent: false, error: "MAIL_FROM isn't set." };
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, html: mail.html, text: mail.text, ...(mail.replyTo ? { reply_to: mail.replyTo } : {}) }),
      });
      if (!res.ok) return { sent: false, error: `Resend: ${(await res.text()).slice(0, 200)}` };
      return { sent: true };
    }
    if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
      const port = Number(process.env.SMTP_PORT) || 465;
      const transport = nodemailer.createTransport({
        host: process.env.SMTP_HOST, port, secure: port === 465,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      });
      await transport.sendMail({ from, to: mail.to, subject: mail.subject, html: mail.html, text: mail.text, replyTo: mail.replyTo ?? undefined });
      return { sent: true };
    }
    return { sent: false, error: "Email isn't set up yet." };
  } catch (e) {
    return { sent: false, error: (e as Error).message.slice(0, 200) };
  }
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
