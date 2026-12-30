import { cleanDomain } from "./domain";
import { appUrl, escapeHtml, sendEmail } from "./email";
import { db } from "./supabase";

// Someone filled in the free website analysis form on digitalryze.com: add them to Sales overview
// as a new lead and email the portal owner (LEAD_ALERT_EMAIL, default zafar@digitalryze.com).
// The same person asking again for the same website (while the lead is still open) isn't added twice.
const ALERT_TO = () => process.env.LEAD_ALERT_EMAIL || "zafar@digitalryze.com";

export type WebsiteLead = { domain: string; name?: string | null; email?: string | null; phone?: string | null; budget?: string | null; notes?: string | null; report?: string | null };

export async function addWebsiteLead(input: WebsiteLead) {
  const l = { ...input, domain: cleanDomain(input.domain) || input.domain };
  const email = l.email?.trim().toLowerCase() || null;
  if (!email) return; // the form always sends one; reports started elsewhere aren't leads
  const { data: open } = await db().from("agency_leads").select("id")
    .eq("contact_email", email).eq("name", l.domain).in("stage", ["new", "call_done", "proposal_sent"]).limit(1);
  if (open?.length) return;

  const notes = [
    `Free website analysis on digitalryze.com for ${l.domain}.`,
    l.budget ? `Monthly marketing budget: ${l.budget}.` : null,
    l.notes?.trim() ? `Their notes: ${l.notes.trim()}` : null,
    l.report ? `Report: ${l.report}` : null,
  ].filter(Boolean).join("\n");
  const { error } = await db().from("agency_leads").insert({
    name: l.domain, contact_name: l.name || null, contact_email: email, contact_phone: l.phone || null,
    source: "Website", services: [], stage: "new", notes,
  });
  if (error) console.error("website lead:", error.message);

  const rows: [string, string][] = [
    ["Website", l.domain], ["Name", l.name || "–"], ["Email", email], ["Phone", l.phone || "–"],
    ["Monthly budget", l.budget || "–"], ["Notes", l.notes?.trim() || "–"], ["Report", l.report || "–"],
  ];
  const link = `${appUrl()}/agency/sales`;
  const html = `<div style="font-family:Inter,Arial,Helvetica,sans-serif;color:#0E1B2C;max-width:560px">
<p style="font-size:16px"><b>New lead from the free website analysis</b></p>
<table style="border-collapse:collapse;font-size:15px">${rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#4A5668">${k}</td><td style="padding:4px 0">${k === "Report" && l.report ? `<a href="${escapeHtml(l.report)}">Open the report</a>` : escapeHtml(v)}</td></tr>`).join("")}</table>
<p style="font-size:15px">It's in Sales overview as a new lead${error ? " (couldn't be saved there, please add it by hand)" : ""}. The report is emailed to them in a few minutes.</p>
<p><a href="${link}" style="display:inline-block;background:#F26B1D;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Open Sales overview</a></p></div>`;
  const text = `New lead from the free website analysis\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nOpen Sales overview: ${link}\n`;
  const sent = await sendEmail({ to: ALERT_TO(), subject: `New lead: ${l.domain}${l.name ? ` (${l.name})` : ""}`, html, text, replyTo: email });
  if (!sent.sent) console.error("website lead email:", sent.error);
}
