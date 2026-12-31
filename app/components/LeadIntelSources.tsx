"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ago, type LiClient } from "@/lib/lead-intel-shared";
import OrdersUpload from "./OrdersUpload";
import { adsAccountList, connectCallrailAction, connectStoreAction, connectCrmAccount, disconnectCallrailAction, disconnectLeadGbp, emailSnippet, gbpLocationList, readSource, removeLeadClient, saveConnection, saveLeadClient, sendTestLead, syncLeadsNow } from "../(dashboard)/agency/leads/actions";

async function safe<T>(call: () => Promise<T>): Promise<T | { error: string }> {
  try { return await call(); } catch { return { error: "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and try again." }; }
}

type Stat = { month: number; last: string | null };
export type SourceStats = { via: Partial<Record<string, Stat>>; channel: Partial<Record<string, Stat>> };
// Online store orders (migration 0044): this month's count, the last order, and the store it came from.
export type OrderStats = { ready: boolean; month: number; last: string | null; store: string | null; testOnly: boolean };
type Tone = "on" | "off" | "warn";

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="li-copy" onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }); }}>{done ? "Copied ✓" : "Copy"}</button>;
}

type GbpAccount = { id: string; email: string | null; forLeads: boolean };

export default function LeadIntelSources({ client, secret, origin, options, optionErrors, stats, canManage, gbpAccounts = [], orders }: {
  client: LiClient; secret: string | null; origin: string; options: { id: string; name: string }[]; optionErrors: string[]; stats: SourceStats; canManage: boolean; gbpAccounts?: GbpAccount[]; orders?: OrderStats;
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
  const orderAddress = `${origin}/api/leads/orders/${client.key}`;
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

  // A connected account's line: its name, when it was last read, or what went wrong.
  const syncStatus = (k: "ads" | "gbp" | "callrail", label: string, st?: Stat): [string, Tone] => {
    const s = client.source_sync?.[k];
    if (s?.error) return [`◐ ${label.slice(2)} · ${s.error}`, "warn"];
    return [`${label}${st?.month != null ? ` · ${st.month} this month` : ""}${s ? ` · read ${when(s.at)}` : " · read when the Overview opens"}`, "on"];
  };

  const cards: { name: string; mark: string; tint: string; ink: string; how: string; status: [string, Tone]; connect?: React.ReactNode; steps: React.ReactNode[]; gets: string }[] = [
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
      name: "Google Ads", mark: "G", tint: "#fff0e8", ink: "#c2410c", how: "Connected account · read every 3 min",
      status: client.ads_account ? syncStatus("ads", `● ${client.ads_name ?? client.ads_account.split("@")[0]}`, stats.via.google_ads) : stats.via.google_ads_form ? [seen(stats.via.google_ads_form)!, "on"] : ["○ Not connected", "off"],
      connect: canManage && <AccountPicker clientId={client.id} kind="ads" current={client.ads_account ?? null} currentName={client.ads_name ?? null} onMsg={setMsg} />,
      steps: ["Click “Choose account” and pick the client's Google Ads account (any account your agency Google Ads login can see).", "Every lead-form lead comes in by itself, with the campaign and the form's answers. The ad spend is read too, for cost per lead / customer.", <>Rather have them instantly? In the lead form: Lead delivery → Webhook → URL: the lead address, Key: the secret key{canManage ? " (above)" : ""}.</>],
      gets: "Lead-form leads with the campaign and answers, and the account's ad spend. Ad clicks that fill a website form are tagged by the snippet.",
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
      name: "Phone calls (CallRail)", mark: "TEL", tint: "#fdecea", ink: "#a3332a", how: "Connected account · instant",
      status: client.callrail ? syncStatus("callrail", `● ${client.callrail.company_name}${client.callrail.webhook ? " · instant" : ""}`, stats.via.callrail) : stats.channel.phone ? [seen(stats.channel.phone)!, "on"] : ["○ Not connected · optional, CallRail has a monthly cost", "off"],
      connect: canManage && <CallrailConnect clientId={client.id} connected={client.callrail?.company_name ?? null} onMsg={setMsg} />,
      steps: ["In CallRail: Settings → Integrations → API Keys → Create API V3 Key. Copy it and click “Connect CallRail”.", "Pick the client's company. RyzeIQ sets up the webhook in CallRail itself, so each call shows up when it ends.", "Use a different tracking number on Google Business Profile, ads and the website to see which channel made the phone ring."],
      gets: "Caller number, call length, answered or missed, recording link and the number's source.",
    },
    {
      name: "Google Business Profile", mark: "GBP", tint: "#e6f2fb", ink: "#0b6aa8", how: "Connected listing · daily",
      status: client.gbp_location ? syncStatus("gbp", `● ${client.gbp_name ?? "Listing connected"}`) : ["○ Not connected", "off"],
      connect: canManage && <AccountPicker clientId={client.id} kind="gbp" current={client.gbp_location ?? null} currentName={client.gbp_name ?? null} onMsg={setMsg} />,
      steps: ["Click “Choose listing” and pick the client's listing. The list shows every listing in the Google accounts at the top of this page. Not there? Click “+ Connect Google account” and sign in with the Google account that manages it.", "Calls show in the Overview's Channel scorecard and in Call leads (one row per day). Google gives daily counts only, 2–3 days late.", <>To label website form leads from the listing, set its website link to <code>{(client.website ? `https://${client.website}` : "https://site.com")}/?utm_source=gbp&amp;utm_medium=organic</code>.</>],
      gets: "Daily call counts from Google Search and Maps.",
    },
    {
      name: "Online store", mark: "SHOP", tint: "#e7f6ec", ink: "#1f7a45", how: "Shopify · WooCommerce · instant",
      status: !orders?.ready ? ["◐ Run migration 0044_li_orders.sql in Supabase to turn this on", "warn"]
        : orders.last ? [orders.testOnly ? `● Test order received ${when(orders.last)} · real orders show here as they come in` : `● ${orders.store ? `${orders.store} · ` : ""}${orders.month} order${orders.month === 1 ? "" : "s"} this month · last ${when(orders.last)}`, "on"]
        : ["○ Not connected", "off"],
      connect: <>{canManage && orders?.ready && <StoreConnect clientId={client.id} connected={!!orders.last && !orders.testOnly} onMsg={setMsg} />}{canManage && orders?.ready && <OrdersUpload clientId={client.id} onMsg={setMsg} />}<details className="li-order-manual"><summary>Or set it up by hand / through Zapier</summary><div className="li-order-addr"><code>{orderAddress}</code><Copy text={orderAddress} /></div></details></>,
      steps: [
        <>Click <b>Connect store</b>, pick Shopify or WooCommerce and paste the store&apos;s key (how to get it is shown in the form). RyzeIQ adds the order webhooks in the store itself and reads the last 60 days of orders.</>,
        "New orders show up the moment they're placed; refunds and cancellations update them. Older orders: “Upload past orders” and the store's export file.",
        "A buyer who was already a lead (same email or phone) marks that lead won, with the order's value. Other stores (Wix, BigCommerce, Etsy…): send orders through Zapier to the order address (“Or set it up by hand”).",
      ],
      gets: "Order number, total, items, the customer, and where the buyer came from (Google Ads, organic Google, social, direct…). Shown in Orders on the Overview.",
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
      {canManage && <GbpAccounts clientId={client.id} accounts={gbpAccounts} onMsg={setMsg} />}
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
          <EmailSnippet clientId={client.id} clientName={client.name} snippet={snippet} onMsg={setMsg} />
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
                {c.connect}
              </div>
            </div>
            <ol>{c.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            <p className="li-gets">{c.gets}</p>
          </section>
        ))}
      </div>

      {canManage && (
        <section className="card li-danger">
          <div><h2>Remove from Lead intelligence</h2><p className="note">Moves {client.name} to Trash (Lead intelligence › Trash). You can put it back there with all its leads and orders; only an owner or admin can delete it for good. Nothing changes in GoHighLevel, monday.com or the Agency dashboard.</p></div>
          <button type="button" className="btn-secondary tt-remove" disabled={busy === "remove"} onClick={async () => {
            if (!confirm(`Move ${client.name} to Trash? You can put it back from Trash.`)) return;
            setBusy("remove");
            const r = await safe(() => removeLeadClient(client.id, client.name));
            if ("error" in r) { setBusy(null); setMsg({ ok: false, text: r.error }); } else router.push("/agency/leads");
          }}>Move to Trash</button>
        </section>
      )}
    </>
  );
}

type Msg = (m: { ok: boolean; text: string } | null) => void;

// Google accounts whose Business Profile listings can be picked: Monthly reports' own, plus any
// connected here only for Lead intelligence.
function GbpAccounts({ clientId, accounts, onMsg }: { clientId: string; accounts: GbpAccount[]; onMsg: Msg }) {
  const router = useRouter();
  const params = useSearchParams();
  const [busy, setBusy] = useState("");
  useEffect(() => {
    const ok = params.get("gbp"), err = params.get("gbp_error");
    if (!ok && !err) return;
    onMsg(err ? { ok: false, text: `Couldn't connect the Google account: ${err}` } : { ok: true, text: "Google account connected. Its listings now show in “Choose listing” for every client." });
    router.replace(window.location.pathname, { scroll: false });
  }, [params, onMsg, router]);
  const connect = `/google/connect?kind=gbp_leads&next=${encodeURIComponent(`/agency/leads/${clientId}/sources`)}`;
  return (
    <section className="card li-gacc">
      <div className="li-gacc-head">
        <div>
          <h2>Google accounts for Business Profile</h2>
          <p className="note">Listings from all of these show in “Choose listing”. A client&apos;s profile in another Google account? Connect that account too. Accounts added here are used only by Lead intelligence.</p>
        </div>
        <a className="btn-primary btn-small" href={connect}>+ Connect Google account</a>
      </div>
      {accounts.length ? (
        <ul className="li-gacc-list">
          {accounts.map((a) => (
            <li key={a.id}>
              <span className="li-gacc-mail">{a.email ?? "Google account"}</span>
              <span className="li-gacc-tag">{a.forLeads ? "Lead intelligence" : "Monthly reports"}</span>
              {a.forLeads
                ? <button type="button" className="btn-secondary btn-small tt-remove" disabled={!!busy} onClick={async () => {
                    if (!confirm(`Disconnect ${a.email ?? "this Google account"}? Clients whose listing is in it stop getting Business Profile counts.`)) return;
                    setBusy(a.id); onMsg(null);
                    const r = await safe(() => disconnectLeadGbp(a.id));
                    setBusy("");
                    onMsg("error" in r ? { ok: false, text: r.error } : { ok: true, text: `Disconnected ${a.email ?? "the Google account"}.` });
                    router.refresh();
                  }}>{busy === a.id ? "Disconnecting…" : "Disconnect"}</button>
                : <span className="li-small">Managed in Monthly reports › GMB</span>}
            </li>
          ))}
        </ul>
      ) : <p className="note">No Google account connected yet.</p>}
    </section>
  );
}

// Google Ads account or Business Profile listing: load the list, choose, save.
function AccountPicker({ clientId, kind, current, currentName, onMsg }: { clientId: string; kind: "ads" | "gbp"; current: string | null; currentName: string | null; onMsg: Msg }) {
  const router = useRouter();
  const [list, setList] = useState<{ id: string; name: string }[] | null>(null);
  const [pick, setPick] = useState(current ?? "");
  const [busy, setBusy] = useState(false);
  const what = kind === "ads" ? "account" : "listing";
  async function load() {
    setBusy(true); onMsg(null);
    const r = await safe(() => (kind === "ads" ? adsAccountList() : gbpLocationList()));
    setBusy(false);
    if ("error" in r) { onMsg({ ok: false, text: r.error }); return; }
    setList(r.list);
    const errs = "errors" in r ? (r.errors as string[]) : [];
    if (errs.length) onMsg({ ok: false, text: errs.join(" ") });
    if (!r.list.length) onMsg({ ok: false, text: kind === "ads" ? "Your Google Ads login can't see any client accounts." : "No Business Profile listings found. Click “+ Connect Google account” at the top of this page and sign in with the Google account that manages the listing." });
  }
  async function save(value: string | null) {
    setBusy(true); onMsg(null);
    const name = value ? list?.find((x) => x.id === value)?.name ?? null : null;
    const r = await safe(() => saveConnection(clientId, kind === "ads" ? { ads_account: value, name } : { gbp_location: value, name }));
    setBusy(false);
    if ("error" in r) { onMsg({ ok: false, text: r.error }); return; }
    onMsg(value ? (r.warn ? { ok: false, text: `Saved, but reading it failed: ${r.warn}` } : { ok: true, text: `Connected ${name ?? ""}. ${kind === "ads" ? "Lead-form leads and ad spend" : "Calls"} now show in the Overview.` }) : { ok: true, text: "Disconnected." });
    setList(null);
    router.refresh();
  }
  if (!list) return (
    <div className="li-connect">
      <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={load}>{busy ? "Loading…" : current ? `Change ${what}` : `Choose ${what}`}</button>
      {current && <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={async () => { setBusy(true); const r = await safe(() => readSource(clientId, kind)); setBusy(false); onMsg("error" in r ? { ok: false, text: r.error } : { ok: true, text: "Read just now." }); router.refresh(); }}>Read now</button>}
      {current && <button type="button" className="btn-secondary btn-small tt-remove" disabled={busy} onClick={() => { if (confirm(`Disconnect ${currentName ?? `this ${what}`}?`)) save(null); }}>Disconnect</button>}
    </div>
  );
  return (
    <div className="li-connect">
      <select className="li-input li-pick" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={`Google ${kind === "ads" ? "Ads account" : "Business Profile listing"}`}>
        <option value="">Choose…</option>
        {list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
      <button type="button" className="btn-primary btn-small" disabled={busy || !pick || pick === current} onClick={() => save(pick)}>{busy ? "Connecting…" : "Save"}</button>
      <button type="button" className="btn-secondary btn-small" onClick={() => setList(null)}>Cancel</button>
    </div>
  );
}

function CallrailConnect({ clientId, connected, onMsg }: { clientId: string; connected: string | null; onMsg: Msg }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [companies, setCompanies] = useState<{ id: string; name: string }[] | null>(null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true); onMsg(null);
    const r = await safe(() => connectCallrailAction(clientId, key, pick || undefined));
    setBusy(false);
    if ("error" in r) { onMsg({ ok: false, text: r.error }); return; }
    if (r.companies) { setCompanies(r.companies); onMsg({ ok: true, text: "Key accepted. Choose the client's company." }); return; }
    onMsg({ ok: true, text: `Connected ${r.connected}.${r.webhook ? " Calls show up as soon as they end." : " Calls are read every 3 minutes (CallRail didn't allow the instant webhook)."}` });
    setOpen(false); setKey(""); setCompanies(null); setPick("");
    router.refresh();
  }
  if (!open) return (
    <div className="li-connect">
      <button type="button" className="btn-secondary btn-small" onClick={() => setOpen(true)}>{connected ? "Change CallRail" : "Connect CallRail"}</button>
      {connected && <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={async () => { setBusy(true); const r = await safe(() => readSource(clientId, "callrail")); setBusy(false); onMsg("error" in r ? { ok: false, text: r.error } : { ok: true, text: "Read just now." }); router.refresh(); }}>Read now</button>}
      {connected && <button type="button" className="btn-secondary btn-small tt-remove" disabled={busy} onClick={async () => { if (!confirm("Disconnect CallRail?")) return; const r = await safe(() => disconnectCallrailAction(clientId)); onMsg("error" in r ? { ok: false, text: r.error } : { ok: true, text: "Disconnected." }); router.refresh(); }}>Disconnect</button>}
    </div>
  );
  return (
    <div className="li-connect-form">
      <label className="ag-field">CallRail API key<input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} disabled={!!companies} /></label>
      {companies && (
        <label className="ag-field">Company
          <select value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Choose…</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      )}
      <div className="li-connect">
        <button type="button" className="btn-primary" disabled={busy || key.trim().length < 20 || (!!companies && !pick)} onClick={go}>{busy ? "Checking…" : "Connect"}</button>
        <button type="button" className="btn-secondary" onClick={() => { setOpen(false); setCompanies(null); setPick(""); }}>Cancel</button>
      </div>
    </div>
  );
}

function StoreConnect({ clientId, connected, onMsg }: { clientId: string; connected: boolean; onMsg: Msg }) {
  const router = useRouter();
  const params = useSearchParams();
  useEffect(() => {
    const ok = params.get("store"), err = params.get("store_error");
    if (!ok && !err) return;
    onMsg(err ? { ok: false, text: `Couldn't connect the store: ${err}` } : { ok: true, text: ok! });
    router.replace(window.location.pathname, { scroll: false });
  }, [params, onMsg, router]);
  const [open, setOpen] = useState(false);
  const [platform, setPlatform] = useState<"shopify" | "woocommerce">("shopify");
  const [shopMode, setShopMode] = useState<"app" | "token">("app");
  const [f, setF] = useState({ store: "", a: "", b: "" });
  const [busy, setBusy] = useState(false);
  const [approve, setApprove] = useState("");
  const [copied, setCopied] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const ready = f.store.trim() && f.a.trim() && (platform === "shopify" && shopMode === "token" ? true : f.b.trim());
  async function go() {
    setBusy(true); onMsg(null);
    const input = platform === "woocommerce" ? { platform, site: f.store, key: f.a, secret: f.b } as const
      : shopMode === "token" ? { platform, shop: f.store, token: f.a } as const : { platform, shop: f.store, clientId: f.a, clientSecret: f.b } as const;
    const r = await safe(() => connectStoreAction(clientId, input));
    if ("approve" in r) { setBusy(false); setApprove(r.approve); return; } // someone with app rights on the store approves it in Shopify first
    setBusy(false);
    if ("error" in r) { onMsg({ ok: false, text: r.error }); return; }
    onMsg({ ok: true, text: `Connected ${r.store}. ${r.imported} order${r.imported === 1 ? "" : "s"} from the last 60 days read in; new orders show up as they're placed.${r.note ? ` ${r.note}` : ""}` });
    setOpen(false); setF({ store: "", a: "", b: "" });
    router.refresh();
  }
  if (!open) return <div className="li-connect"><button type="button" className="btn-secondary btn-small" onClick={() => setOpen(true)}>{connected ? "Connect again / another store" : "Connect store"}</button></div>;
  if (approve) return (
    <div className="li-connect-form li-approve">
      <p><b>One more step: the store has to approve the app in Shopify.</b></p>
      <p className="note">Only the store owner, or staff with the “Manage and install apps” permission, can approve it. If you see “Unauthorized Access” in Shopify, copy the link below and send it to the store owner. They click it, press Install, and the store connects. No RyzeIQ login needed. The link works for 7 days.</p>
      <div className="li-order-addr"><code>{approve}</code></div>
      <div className="li-connect">
        <button type="button" className="btn-primary" onClick={async () => { await navigator.clipboard.writeText(approve).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>{copied ? "Copied ✓" : "Copy link for the store owner"}</button>
        <a className="btn-secondary" href={approve}>I can approve it: open Shopify</a>
        <button type="button" className="btn-secondary" onClick={() => { setApprove(""); setOpen(false); setF({ store: "", a: "", b: "" }); }}>Done</button>
      </div>
    </div>
  );
  return (
    <div className="li-connect-form">
      <div className="li-connect">
        <button type="button" className={platform === "shopify" ? "btn-primary btn-small" : "btn-secondary btn-small"} onClick={() => setPlatform("shopify")}>Shopify</button>
        <button type="button" className={platform === "woocommerce" ? "btn-primary btn-small" : "btn-secondary btn-small"} onClick={() => setPlatform("woocommerce")}>WooCommerce</button>
      </div>
      {platform === "shopify" ? (
        <>
          <label className="ag-field">Store address<input value={f.store} onChange={set("store")} placeholder="aira-euro.myshopify.com" autoComplete="off" /></label>
          {shopMode === "app" ? (
            <>
              <p className="note">Use a Shopify app&apos;s <b>Client ID</b> and <b>Client secret</b> (Dev Dashboard → the app → Settings). The app needs the <b>read_orders</b> scope and, in its configuration, the redirect URL <code>https://portal.digitalryze.com/api/shopify/callback</code>. If the app belongs to DigitalRyze (custom distribution to this store), you get an approval link for the store owner.</p>
              <label className="ag-field">Client ID<input value={f.a} onChange={set("a")} autoComplete="off" /></label>
              <label className="ag-field">Client secret<input type="password" value={f.b} onChange={set("b")} autoComplete="off" /></label>
              <button type="button" className="li-linkbtn" onClick={() => { setShopMode("token"); setF({ ...f, a: "", b: "" }); }}>Have an Admin API access token (shpat_…) instead?</button>
            </>
          ) : (
            <>
              <label className="ag-field">Admin API access token<input type="password" value={f.a} onChange={set("a")} placeholder="shpat_…" autoComplete="off" /></label>
              <button type="button" className="li-linkbtn" onClick={() => { setShopMode("app"); setF({ ...f, a: "", b: "" }); }}>Use Client ID and secret instead</button>
            </>
          )}
        </>
      ) : (
        <>
          <label className="ag-field">Store website<input value={f.store} onChange={set("store")} placeholder="aira.com" autoComplete="off" /></label>
          <p className="note">In WordPress: <b>WooCommerce → Settings → Advanced → REST API → Add key</b>. Description “RyzeIQ”, Permissions <b>Read/Write</b>, then <b>Generate API key</b> and copy both values.</p>
          <label className="ag-field">Consumer key<input value={f.a} onChange={set("a")} placeholder="ck_…" autoComplete="off" /></label>
          <label className="ag-field">Consumer secret<input type="password" value={f.b} onChange={set("b")} placeholder="cs_…" autoComplete="off" /></label>
        </>
      )}
      <p className="note">The key is used once to set things up and is never saved.</p>
      <div className="li-connect">
        <button type="button" className="btn-primary" disabled={busy || !ready} onClick={go}>{busy ? "Connecting… (reading recent orders)" : "Connect"}</button>
        <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}

function EmailSnippet({ clientId, clientName, snippet, onMsg }: { clientId: string; clientName: string; snippet: string; onMsg: Msg }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const body = `Hi,\n\nPlease add this one line to every page of ${clientName}'s website, just before </head>:\n\n${snippet}\n\nWordPress: install the free "WPCode" plugin → Code Snippets → Header & Footer → paste it in Header → Save.\nWix / Squarespace / Webflow / Shopify: Settings → Custom code (or Code injection) → Header → paste → Save / Publish.\n\nIt doesn't change how the site looks. It sends the site's form enquiries to our lead dashboard.\n\nThank you`;
  const mailto = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(`Website code to add for ${clientName}`)}&body=${encodeURIComponent(body)}`;
  if (!open) return <p className="li-small"><button type="button" className="li-darklink" onClick={() => setOpen(true)}>✉ Email it to the web developer</button></p>;
  return (
    <form className="li-email" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true); onMsg(null);
      const r = await safe(() => emailSnippet(clientId, to));
      setBusy(false);
      if ("error" in r) onMsg({ ok: false, text: r.error });
      else { onMsg({ ok: true, text: `Sent to ${to}, with the steps for WordPress, Wix, Squarespace, Webflow and Shopify.` }); setOpen(false); setTo(""); }
    }}>
      <label className="sr-only" htmlFor="li-dev-email">Web developer&apos;s email</label>
      <input id="li-dev-email" type="email" placeholder="developer@example.com" value={to} onChange={(e) => setTo(e.target.value)} />
      <button type="submit" className="li-copy" disabled={busy || !to.includes("@")}>{busy ? "Sending…" : "Send"}</button>
      <a className="li-darklink" href={mailto}>Open in my email</a>
      <button type="button" className="li-darklink" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}
