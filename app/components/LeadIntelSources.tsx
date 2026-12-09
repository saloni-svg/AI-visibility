"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ago, type LiClient } from "@/lib/lead-intel-shared";
import { connectCrmAccount, removeLeadClient, saveLeadClient, sendTestLead, syncLeadsNow } from "../(dashboard)/agency/leads/actions";

async function safe<T>(call: () => Promise<T>): Promise<T | { error: string }> {
  try { return await call(); } catch { return { error: "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and try again." }; }
}

type Stat = { month: number; last: string | null };
export type SourceStats = { via: Partial<Record<string, Stat>>; channel: Partial<Record<string, Stat>> };
type Tone = "on" | "off" | "warn";

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="li-copy" onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }); }}>{done ? "Copied ✓" : "Copy"}</button>;
}

export default function LeadIntelSources({ client, secret, origin, options, optionErrors, stats, canManage }: {
  client: LiClient; secret: string | null; origin: string; options: { id: string; name: string }[]; optionErrors: string[]; stats: SourceStats; canManage: boolean;
}) {
  const router = useRouter();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => setNow(Date.now()), []);
  const [showSecret, setShowSecret] = useState(false);
  const [crm, setCrm] = useState(client.crm_account ?? "");
  const [opts, setOpts] = useState(options);
  const [form, setForm] = useState<"" | "ghl" | "monday">("");
  const [f, setF] = useState({ token: "", locationId: "", name: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const address = `${origin}/api/leads/in/${client.key}`;
  const snippet = `<script src="${origin}/t.js" data-c="${client.key}" async></script>`;
  const when = (iso: string | null) => (now ? ago(iso, now) : "");
  const seen = (s?: Stat) => (s?.last ? `● ${s.month} lead${s.month === 1 ? "" : "s"} this month · last ${when(s.last)}` : null);

  async function act(name: string, fn: () => Promise<{ ok: true } | { error: string }>, ok: string) {
    setBusy(name); setMsg(null);
    const r = await safe(fn);
    setBusy(null);
    setMsg("error" in r ? { ok: false, text: r.error } : { ok: true, text: ok });
    if (!("error" in r)) router.refresh();
  }

  const crmName = opts.find((o) => o.id === client.crm_account)?.name;
  const isGhl = client.crm_account?.startsWith("ghl:"), isMonday = client.crm_account?.startsWith("monday:");
  const crmStatus = (kind: "ghl" | "monday"): [string, Tone] => {
    const on = kind === "ghl" ? isGhl : isMonday;
    if (!on) return kind === "ghl" && stats.via.ghl ? [seen(stats.via.ghl)!, "on"] : ["○ Not connected for this client", "off"];
    if (client.sync_error) return [`◐ ${client.sync_error}`, "warn"];
    return [`● ${crmName ?? "Connected"}${client.synced_at ? ` · read ${when(client.synced_at)}` : " · first read when the Overview opens"}`, "on"];
  };

  const cards: { name: string; mark: string; tint: string; ink: string; how: string; status: [string, Tone]; steps: React.ReactNode[]; gets: string }[] = [
    {
      name: "Website forms", mark: "WEB", tint: "#e6f4ec", ink: "#1f6b3d", how: "Snippet · instant",
      status: client.snippet_seen_at ? [`● Installed on ${client.snippet_host ?? "the site"} · seen ${when(client.snippet_seen_at)}${stats.via.snippet ? ` · ${stats.via.snippet.month} leads this month` : ""}`, now && now - Date.parse(client.snippet_seen_at) > 3 * 86_400_000 ? "warn" : "on"] : ["○ Snippet not seen yet", "off"],
      steps: ["Add the website snippet above to every page of the site (once).", "Every form on the site is caught, whichever plugin it uses. Password and card fields are never sent.", "To skip a form (a login or search box), add data-ryzeiq=\"off\" to it."],
      gets: "Name, email, phone, message, the page, and where the visitor came from: Google Ads (campaign + keyword), organic Google, Facebook / Instagram, other sites or direct.",
    },
    {
      name: "GoHighLevel", mark: "GHL", tint: "#efe6fb", ink: "#6b3fb0", how: "Workflow webhook · instant, and read every 3 min",
      status: crmStatus("ghl"),
      steps: ["Click “+ Connect GoHighLevel” above and paste the sub-account's key and Location ID (or pick it in the list if it's already connected).", <>For instant leads: GoHighLevel → Automation → Workflows → trigger <b>Contact Created</b> → action <b>Webhook</b> (POST) → paste the lead address.</>, "Stage changes and won / lost in GoHighLevel update here within a few minutes."],
      gets: "Every new contact, its source, and its pipeline stage.",
    },
    {
      name: "Google Ads lead forms", mark: "G", tint: "#fff0e8", ink: "#c2410c", how: "Webhook · instant",
      status: stats.via.google_ads_form ? [seen(stats.via.google_ads_form)!, "on"] : ["○ Not set up", "off"],
      steps: ["Google Ads → Assets → Lead form → open the form → Lead delivery → Webhook integration.", <>Webhook URL: the lead address. Key: the secret key{canManage ? " (above)" : " (ask an owner or admin)"}.</>, "Click “Send test data”: it shows up in the Overview's live feed."],
      gets: "Contact details and the form's questions. Ad clicks that fill a website form are tagged by the snippet.",
    },
    {
      name: "Meta lead forms", mark: "f", tint: "#e8eefc", ink: "#2a4bb0", how: "Through GoHighLevel or Zapier · instant",
      status: stats.channel.meta ? [seen(stats.channel.meta)!, "on"] : ["○ No Meta leads yet", "off"],
      steps: ["Easiest: connect the Facebook page in GoHighLevel (Settings → Integrations → Facebook) so lead-form leads become GHL contacts, then use the GoHighLevel workflow above.", "Or in Zapier / Make: “Facebook Lead Ads → New lead” → Webhook POST to the lead address with source = Facebook Ads.", "A direct Meta connection comes later (it needs Meta to approve RyzeIQ's app)."],
      gets: "Contact details, campaign and form answers.",
    },
    {
      name: "monday.com", mark: "MON", tint: "#fff3d6", ink: "#8a5a00", how: "Read every 3 min",
      status: crmStatus("monday"),
      steps: ["Click “+ Connect monday.com” above and paste the token (once), then pick the client's board, folder or whole workspace in the list and Save.", "A workspace or folder counts its boards together; each board is a stage (Closes = won, Unqualified / Hire Other = lost).", "The item's date-added column is used as the lead's date."],
      gets: "Every item, its date, source column and stage.",
    },
    {
      name: "Phone calls", mark: "TEL", tint: "#fdecea", ink: "#a3332a", how: "Call tracking · instant",
      status: stats.channel.phone ? [seen(stats.channel.phone)!, "on"] : ["○ Not set up · optional, has a monthly cost", "off"],
      steps: ["Pick a call-tracking provider: CallRail (easiest) or Twilio (cheapest).", "Buy tracking numbers that forward to the client's phone; in the provider's webhook settings paste the lead address (“call completed”).", "Use a different number on Google Business Profile, ads and the website to see which channel made the phone ring."],
      gets: "Caller number, call length, recording link and the number's source.",
    },
    {
      name: "Google Business Profile", mark: "GBP", tint: "#e6f2fb", ink: "#0b6aa8", how: "Website clicks · instant",
      status: stats.channel.gbp ? [seen(stats.channel.gbp)!, "on"] : ["○ No leads tagged yet", "off"],
      steps: [<>In the Business Profile, set the website link to <code>{(client.website ? `https://${client.website}` : "https://site.com")}/?utm_source=gbp&amp;utm_medium=organic</code> so form leads from it are labelled.</>, "Google only shares call counts (daily, 2–3 days late): they're in Monthly reports › GMB.", "For each call with the caller's number, put a call-tracking number on the profile (Phone calls)."],
      gets: "Leads from people who found the client on Google Maps.",
    },
    {
      name: "Zapier, Make & other tools", mark: "API", tint: "#f3f1ec", ink: "#3a3e47", how: "Webhook · instant",
      status: stats.via.webhook ? [seen(stats.via.webhook)!, "on"] : ["○ Not set up", "off"],
      steps: ["In the tool, add a “Webhook / POST” step to the lead address.", "Send name, email, phone, message and source (e.g. source = Thumbtack). JSON or form fields both work.", "Works for Typeform, Calendly, Jobber, Thumbtack, chat widgets and similar."],
      gets: "Whatever the tool sends; extra fields are kept with the lead.",
    },
  ];

  return (
    <>
      {msg && <p className={msg.ok ? "li-ok" : "field-error"} role="status">{msg.text}</p>}
      <section className="li-dark">
        <div>
          <h2>1 · This client&apos;s lead address</h2>
          <p>Paste it into any tool that can send leads (GoHighLevel workflow, Google Ads lead forms, call tracking, Zapier). Every lead sent here is filed under {client.name}.</p>
          <div className="li-code"><code>{address}</code><Copy text={address} /></div>
          <p className="li-small">
            {canManage && secret && <>Secret key (for Google Ads): <code>{showSecret ? secret : "••••••••"}</code> <button type="button" className="li-darklink" onClick={() => setShowSecret(!showSecret)}>{showSecret ? "Hide" : "Show"}</button>{showSecret && <Copy text={secret} />} · </>}
            <button type="button" className="li-darklink" disabled={busy === "test"} onClick={() => act("test", () => sendTestLead(client.id), "Test lead sent. Open Overview to see it in the live feed.")}>{busy === "test" ? "Sending…" : "Send a test lead"}</button>
          </p>
        </div>
        <div>
          <h2>2 · Website snippet <span className="li-pill">Recommended</span></h2>
          <p>One line on the client&apos;s site catches every form and labels where the visitor came from: Google Ads (campaign + keyword), organic Google, Facebook, Instagram, direct.</p>
          <div className="li-code"><code className="li-code-green">{snippet}</code><Copy text={snippet} /></div>
          <p className="li-small">{client.snippet_seen_at ? <span className="li-ok-dark">● Installed · seen on {client.snippet_host ?? "the site"} {when(client.snippet_seen_at)}</span> : "○ Not seen yet: it reports in when someone opens the site."} · WordPress: paste it with the free “WPCode” plugin (Header).</p>
        </div>
      </section>

      <section className="card li-crm">
        <div>
          <h2>GoHighLevel or monday.com</h2>
          <p className="note">Leads and their stages are read from here every 3 minutes while the Overview is open. Not in the list? Connect it below (it&apos;s also used by Monthly reports).</p>
        </div>
        {canManage ? (
          <div className="li-crm-row">
            <select className="li-input" value={crm} onChange={(e) => setCrm(e.target.value)} aria-label="GoHighLevel sub-account or monday.com board">
              <option value="">Not connected</option>
              {opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              {client.crm_account && !opts.some((o) => o.id === client.crm_account) && <option value={client.crm_account}>Current choice (not found any more)</option>}
            </select>
            <button type="button" className="btn-primary" disabled={busy === "crm" || crm === (client.crm_account ?? "")} onClick={() => act("crm", () => saveLeadClient(client.id, { crm_account: crm || null }), crm ? "Saved. Leads are read now." : "Disconnected.").then(() => { if (crm) safe(() => syncLeadsNow(client.id)).then(() => router.refresh()); })}>Save</button>
            {client.crm_account && <button type="button" className="btn-secondary" disabled={busy === "sync"} onClick={() => act("sync", () => syncLeadsNow(client.id), "Read just now.")}>{busy === "sync" ? "Reading…" : "Read now"}</button>}
          </div>
        ) : <p className="note">{crmName ?? (client.crm_account ? "Connected" : "Not connected")}</p>}
        {canManage && (
          <div className="li-connect">
            <button type="button" className={`btn-secondary btn-small${form === "ghl" ? " is-on" : ""}`} onClick={() => { setForm(form === "ghl" ? "" : "ghl"); setF({ token: "", locationId: "", name: "" }); }}>+ Connect GoHighLevel</button>
            <button type="button" className={`btn-secondary btn-small${form === "monday" ? " is-on" : ""}`} onClick={() => { setForm(form === "monday" ? "" : "monday"); setF({ token: "", locationId: "", name: "" }); }}>+ Connect monday.com</button>
          </div>
        )}
        {canManage && form && (
          <form className="li-connect-form" onSubmit={async (e) => {
            e.preventDefault();
            setBusy("connect"); setMsg(null);
            const r = await safe(() => connectCrmAccount(client.id, { provider: form, token: f.token, locationId: f.locationId, name: f.name }));
            setBusy(null);
            if ("error" in r) { setMsg({ ok: false, text: r.error }); return; }
            setOpts(r.options);
            if (r.selected) {
              setCrm(r.selected);
              setMsg({ ok: true, text: `Connected ${r.name} and chose it for ${client.name}. Reading leads now…` });
              await safe(() => syncLeadsNow(client.id));
            } else setMsg({ ok: true, text: `Connected ${r.name}. Now choose ${client.name}'s board or workspace in the list above and click Save.` });
            setForm(""); setF({ token: "", locationId: "", name: "" });
            router.refresh();
          }}>
            {form === "ghl" ? (
              <>
                <p className="note">In the client&apos;s GoHighLevel sub-account: <b>Settings → Private Integrations → Create new integration</b>. Tick the scopes <b>View Contacts</b>, <b>View Opportunities</b> and <b>View Locations</b>, then copy the key. The Location ID is in <b>Settings → Business Profile</b>.</p>
                <label className="ag-field">Private Integration key<input type="password" autoComplete="off" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} placeholder="pit-…" /></label>
                <label className="ag-field">Location ID<input value={f.locationId} onChange={(e) => setF({ ...f, locationId: e.target.value })} placeholder="e.g. ve9EPM428h8vShlRW1KT" /></label>
              </>
            ) : (
              <>
                <p className="note">In monday.com: click your profile picture → <b>Developers → My access tokens</b>, then copy the token. One connection covers every board you can see; then pick {client.name}&apos;s board or workspace in the list.</p>
                <label className="ag-field">monday.com API token<input type="password" autoComplete="off" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} /></label>
              </>
            )}
            <div className="li-connect">
              <button type="submit" className="btn-primary" disabled={busy === "connect" || !f.token.trim()}>{busy === "connect" ? "Checking the key…" : "Connect"}</button>
              <button type="button" className="btn-secondary" onClick={() => setForm("")}>Cancel</button>
            </div>
          </form>
        )}
        {client.crm_account && <p className={client.sync_error ? "field-error" : "note"}>{client.sync_error ? `Last read had a problem: ${client.sync_error}` : client.synced_at ? `Last read ${when(client.synced_at)}.` : "Not read yet."}</p>}
        {optionErrors.map((e) => <p key={e} className="field-error">{e}</p>)}
      </section>

      <div className="li-sec-head li-sources-head">
        <h2>Sources</h2>
        <p className="note"><span className="li-on">●</span> receiving · <span className="li-warn">◐</span> needs a look · <span className="muted">○</span> not set up</p>
      </div>
      <div className="li-cards">
        {cards.map((c) => (
          <section key={c.name} className="card li-card">
            <div className="li-card-top">
              <span className="li-mark" style={{ background: c.tint, color: c.ink }} aria-hidden="true">{c.mark}</span>
              <div>
                <h3>{c.name} <span className="note">{c.how}</span></h3>
                <p className={`li-card-status li-${c.status[1]}`}>{c.status[0]}</p>
              </div>
            </div>
            <ol>{c.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            <p className="li-gets">{c.gets}</p>
          </section>
        ))}
      </div>

      {canManage && (
        <section className="card li-danger">
          <div><h2>Remove from Lead intelligence</h2><p className="note">Deletes {client.name}&apos;s leads here and stops the lead address. Nothing changes in GoHighLevel, monday.com or the Agency dashboard.</p></div>
          <button type="button" className="btn-secondary tt-remove" disabled={busy === "remove"} onClick={async () => {
            if (!confirm(`Remove ${client.name} and all its leads from Lead intelligence? This can't be undone.`)) return;
            setBusy("remove");
            const r = await safe(() => removeLeadClient(client.id, client.name));
            if ("error" in r) { setBusy(null); setMsg({ ok: false, text: r.error }); } else router.push("/agency/leads");
          }}>Remove client</button>
        </section>
      )}
    </>
  );
}
