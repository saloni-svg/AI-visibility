"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ago, change, CHANNELS, duration, fromCrm, inRange, LI_STATUS, PAID, periodRange, PERIODS, VIA,
  isCall, LI_QUALITY, type Channel, type LiClient, type LiDaily, type LiLead, type LiQuality, type LiStatus, type Period,
} from "@/lib/lead-intel-shared";
import { addLiLead, changeLiLead, deleteLiLead, leadSpend, leadUpdates, orderUpdates, trashOrderAction } from "../(dashboard)/agency/leads/actions";
import { counts as orderCounts, money as orderMoney, ORDER_STATUS, type LiOrder } from "@/lib/lead-orders-shared";
import LeadIntelOrders from "./LeadIntelOrders";
import Icon from "./Icon";

async function safe<T>(call: () => Promise<T>): Promise<T | { error: string }> {
  try { return await call(); } catch { return { error: "RyzeIQ was just updated. Reload the page (⌘R or Ctrl+R) and try again." }; }
}

type Person = { id: string; name: string };
type Live = Pick<LiClient, "synced_at" | "sync_error" | "snippet_seen_at" | "snippet_host" | "source_sync">;
const POLL = 10_000;
const DAY = 86_400_000;
const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n < 100 ? 2 : 0 });
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
const isoDay = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
// Live feed time: "Today, 3:05 pm" / "Yesterday, 3:05 pm" / "9 Dec, 3:05 pm".
function clock(iso: string, now: number): string {
  const d = new Date(iso), t = d.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true });
  const day = (x: Date) => x.toDateString();
  if (day(d) === day(new Date(now))) return `Today, ${t}`;
  if (day(d) === day(new Date(now - DAY))) return `Yesterday, ${t}`;
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${t}`;
}
const who = (l: LiLead) => l.name || l.email || l.phone || "Unknown";
const waiting = (l: LiLead) => !l.first_reply_at && l.status === "new" && l.via !== "google_ads_call"; // Google hides the caller's number
// "148 s" / "148" → "2 min 28 s", so a call's length isn't mistaken for how long ago it came in.
function callLength(v: string | undefined): string {
  const n = v == null ? NaN : Number(String(v).replace(/\s*(s|sec|secs|seconds)$/i, ""));
  if (!Number.isFinite(n)) return v ?? "–";
  if (n < 60) return `${Math.round(n)} s`;
  const m = Math.floor(n / 60), sec = Math.round(n % 60);
  return `${m} min${sec ? ` ${sec} s` : ""}`;
}

// A call's details, whichever tool it came from (Google Ads call details, CallRail, call tracking).
function callInfo(l: LiLead) {
  const d = l.details ?? {};
  const status = d["Call status"] ?? (d.Answered === "No" ? "Missed" : d.Answered === "Yes" ? "Received" : l.message === "Missed call" ? "Missed" : "–");
  return {
    duration: callLength(d.Duration ?? d["Call length"]), status,
    source: d["Call source"] ?? (l.source_label ?? "").replace(/^phone call( · )?/i, "") ?? "–",
    type: d["Call type"] ?? "–",
    caller: l.name || l.phone || "Number hidden by Google",
  };
}

// clientView: the client's own Client dashboard (no adding or removing leads, no source set-up).
// orders: the store's newest orders (Online store connected), shown in the Live feed with the leads.
export default function LeadIntelClient({ client, initial, daily, team, meId, canManage, clientView = false, orders: initialOrders }: { client: LiClient; initial: LiLead[]; daily: LiDaily[]; team: Person[]; meId: string; canManage: boolean; clientView?: boolean; orders?: LiOrder[] }) {
  const [orders, setOrders] = useState<LiOrder[]>(() => initialOrders ?? []);
  // Clients with an online store open on Sales; a switch shows the leads.
  const [view, setView] = useState<"sales" | "leads">(() => (initialOrders?.length ? "sales" : "leads"));
  const knownOrders = useRef(new Set((initialOrders ?? []).map((o) => o.id)));
  const [leads, setLeads] = useState<Map<string, LiLead>>(() => new Map(initial.map((l) => [l.id, l])));
  const [live, setLive] = useState<Live>(client);
  const [checked, setChecked] = useState<number | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [period, setPeriod] = useState<Period>("month");
  const [spend, setSpend] = useState<{ v: Partial<Record<Channel, number>>; note: string | null } | null>(null);
  const [filter, setFilter] = useState<{ q: string; channel: string; status: string }>({ q: "", channel: "", status: "" });
  const [show, setShow] = useState(50);
  const [kind, setKind] = useState<"online" | "calls">("online");
  const [open, setOpen] = useState<LiLead | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const since = useRef(initial.reduce((m, l) => (l.updated_at > m ? l.updated_at : m), "1970-01-01T00:00:00Z"));
  const known = useRef(new Set(initial.map((l) => l.id)));
  const names = useMemo(() => new Map(team.map((t) => [t.id, t.name])), [team]);

  // Live: ask for anything new or changed every 10 seconds (and when the tab comes back).
  const watchOrders = initialOrders != null;
  const poll = useCallback(async () => {
    if (watchOrders) {
      safe(() => orderUpdates(client.id)).then((o) => {
        if ("error" in o) return;
        const added = o.orders.filter((x) => !knownOrders.current.has(x.id)).map((x) => x.id);
        added.forEach((id) => knownOrders.current.add(id));
        setOrders((cur) => {
          const m = new Map(cur.map((x) => [x.id, x]));
          for (const x of o.orders) m.set(x.id, { ...x, lead_since: m.get(x.id)?.lead_since ?? null });
          return [...m.values()].sort((a, b) => b.ordered_at.localeCompare(a.ordered_at));
        });
        if (added.length) {
          setFresh((f) => new Set([...f, ...added]));
          setTimeout(() => setFresh((f) => { const n = new Set(f); added.forEach((id) => n.delete(id)); return n; }), 8000);
        }
      });
    }
    const r = await safe(() => leadUpdates(client.id, since.current));
    if ("error" in r) return;
    setChecked(Date.now());
    setLive(r.client);
    if (!r.leads.length) return;
    const added = r.leads.filter((l) => !known.current.has(l.id) && !l.removed_at).map((l) => l.id);
    added.forEach((id) => known.current.add(id));
    for (const l of r.leads) if (l.updated_at > since.current) since.current = l.updated_at;
    setLeads((cur) => { const next = new Map(cur); for (const l of r.leads) { if (l.removed_at) next.delete(l.id); else next.set(l.id, l); } return next; });
    if (added.length) {
      setFresh((f) => new Set([...f, ...added]));
      setTimeout(() => setFresh((f) => { const n = new Set(f); added.forEach((id) => n.delete(id)); return n; }), 8000);
    }
  }, [client.id, watchOrders]);
  useEffect(() => {
    setNow(Date.now()); poll();
    const t = setInterval(() => { if (!document.hidden) poll(); }, POLL);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const vis = () => { if (!document.hidden) poll(); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); clearInterval(tick); document.removeEventListener("visibilitychange", vis); };
  }, [poll]);

  const range = useMemo(() => periodRange(period), [period]);
  useEffect(() => {
    if (period === "all") { setSpend({ v: {}, note: "Choose a period to see ad costs." }); return; }
    setSpend(null);
    const to = Number.isFinite(range.to) ? range.to - DAY : Date.now();
    let off = false;
    safe(() => leadSpend(client.id, isoDay(range.from), isoDay(to))).then((r) => { if (!off) setSpend("error" in r ? { v: {}, note: null } : { v: r.spend, note: r.note }); });
    return () => { off = true; };
  }, [client.id, period, range]);

  const all = useMemo(() => [...leads.values()].sort((a, b) => b.received_at.localeCompare(a.received_at)), [leads]);
  const hasStore = watchOrders && orders.length > 0;
  const sales = hasStore && view === "sales";
  const feed = useMemo(() => [
    ...(sales ? [] : all.slice(0, 5).map((l) => ({ t: l.received_at, l, o: null }))),
    ...(sales ? orders.slice(0, 5).map((o) => ({ t: o.ordered_at, l: null, o })) : []),
  ].sort((a, b) => b.t.localeCompare(a.t)).slice(0, 5), [all, orders, sales]);
  const inPeriod = useMemo(() => all.filter((l) => inRange(l.received_at, range.from, range.to)), [all, range]);
  const prev = useMemo(() => (range.label ? all.filter((l) => inRange(l.received_at, range.prevFrom, range.prevTo)) : []), [all, range]);

  const stats = useMemo(() => {
    const won = inPeriod.filter((l) => l.status === "won");
    const prevWon = prev.filter((l) => l.status === "won").length;
    const today = now ? all.filter((l) => isoDay(Date.parse(l.received_at)) === isoDay(now)) : [];
    const replied = inPeriod.filter((l) => l.first_reply_at);
    const times = replied.map((l) => Date.parse(l.first_reply_at!) - Date.parse(l.received_at)).filter((x) => x >= 0);
    const avg = times.length ? times.reduce((s, x) => s + x, 0) / times.length : null;
    const fast = times.filter((x) => x <= 5 * 60_000).length;
    const totalSpend = Object.values(spend?.v ?? {}).reduce((s, x) => s + (x ?? 0), 0);
    return { won, prevWon, today, avg, fast, replies: times.length, totalSpend, wonValue: won.reduce((s, l) => s + (l.value ?? 0), 0) };
  }, [inPeriod, prev, all, now, spend]);

  // Google Business Profile: daily counts (not people), shown beside the leads.
  const gbp = useMemo(() => {
    const rows = daily.filter((d) => inRange(`${d.day}T12:00:00`, range.from, range.to));
    return rows.length ? { calls: rows.reduce((s, d) => s + d.calls, 0), web: rows.reduce((s, d) => s + d.website_clicks, 0), dir: rows.reduce((s, d) => s + d.directions, 0), last: rows[rows.length - 1].day } : null;
  }, [daily, range]);

  const channels = useMemo(() => {
    const m = new Map<Channel, { leads: number; won: number }>();
    for (const l of inPeriod) { const r = m.get(l.channel) ?? { leads: 0, won: 0 }; r.leads++; if (l.status === "won") r.won++; m.set(l.channel, r); }
    for (const c of PAID) if (spend?.v[c] && !m.has(c)) m.set(c, { leads: 0, won: 0 });
    const rows = [...m].map(([c, r]) => {
      const sp = PAID.includes(c) ? spend?.v[c] ?? null : 0;
      return { c, ...r, spend: sp, cpl: sp && r.leads ? sp / r.leads : null, cpc: sp && r.won ? sp / r.won : null };
    }).sort((a, b) => b.leads - a.leads);
    const best = rows.filter((r) => r.cpc != null).sort((a, b) => a.cpc! - b.cpc!)[0]?.c;
    return rows.map((r) => ({
      ...r,
      verdict: r.c === best && rows.filter((x) => x.cpc != null).length > 1 ? { t: "Best value – scale up", tone: "good" }
        : r.spend && !r.won && r.leads >= 5 ? { t: "Many leads, no wins yet", tone: "warn" }
        : r.spend && !r.leads ? { t: "Spending, no leads", tone: "bad" }
        : r.spend === 0 && r.leads ? { t: "No ad cost", tone: "free" }
        : r.won ? { t: "Bringing customers", tone: "info" } : { t: "–", tone: "none" },
    }));
  }, [inPeriod, spend]);

  // What needs doing now.
  const alerts = useMemo(() => {
    if (!now) return [];
    const out: { tone: string; title: string; detail: string; action?: { label: string; run: () => void } }[] = [];
    // Leads still to mark Qualified / Unqualified (the agency's job), this period.
    const unmarked = inPeriod.filter((l) => !l.quality);
    if (unmarked.length) out.push({ tone: "info", title: `${unmarked.length} lead${unmarked.length > 1 ? "s" : ""} to mark Qualified or Unqualified`, detail: unmarked.slice(0, 3).map((l) => `${who(l)} (${ago(l.received_at, now)})`).join(" · "), action: { label: "Show", run: () => { setKind(unmarked.every(isCall) ? "calls" : "online"); setFilter({ q: "", channel: "", status: "q:none" }); document.getElementById("li-all")?.scrollIntoView({ behavior: "smooth" }); } } });
    const missed = inPeriod.filter((l) => isCall(l) && callInfo(l).status === "Missed");
    if (missed.length) out.push({ tone: "warn", title: `${missed.length} missed call${missed.length > 1 ? "s" : ""} ${range.label ? "this period" : ""}`.trim(), detail: `Out of ${inPeriod.filter(isCall).length} tracked calls. Missed ad calls are paid clicks with no conversation.`, action: { label: "Show", run: () => { setKind("calls"); setFilter({ q: "", channel: "", status: "" }); document.getElementById("li-all")?.scrollIntoView({ behavior: "smooth" }); } } });
    const SRC = { ads: "Google Ads", gbp: "Google Business Profile", callrail: "CallRail" } as const;
    for (const [k, v] of Object.entries(live.source_sync ?? {})) {
      if (!v?.error) continue;
      const project = v.error.match(/project \(?(\d{6,})\)?/)?.[1];
      const google = /One-time Google setting|has not been used in project/.test(v.error);
      out.push({
        tone: "bad", title: google ? `${SRC[k as keyof typeof SRC] ?? k}: one Google setting to turn on` : `${SRC[k as keyof typeof SRC] ?? k} couldn't be read`,
        detail: google ? "Google's Business Profile Performance API is off for RyzeIQ's Google Cloud project. Turn it on once (Enable), wait 5 minutes, and the calls come in." : v.error,
        action: google && project ? { label: "Enable", run: () => { window.open(`https://console.cloud.google.com/apis/library/businessprofileperformance.googleapis.com?project=${project}`, "_blank"); } } : { label: "Fix", run: () => { location.href = `/agency/leads/${client.id}/sources`; } },
      });
    }
    if (live.sync_error) out.push({ tone: "bad", title: "GoHighLevel / monday.com couldn't be read", detail: live.sync_error, action: { label: "Fix", run: () => { location.href = `/agency/leads/${client.id}/sources`; } } });
    if (live.snippet_seen_at && now - Date.parse(live.snippet_seen_at) > 3 * DAY) out.push({ tone: "warn", title: "Website snippet quiet", detail: `Last seen on ${live.snippet_host ?? "the site"} ${ago(live.snippet_seen_at, now)}. Check it's still on the website.` });
    // A channel that usually brings leads but has gone quiet.
    const recent = all.filter((l) => now - Date.parse(l.received_at) < 60 * DAY && l.via !== "manual");
    const by = new Map<Channel, number[]>();
    for (const l of recent) { const t = by.get(l.channel) ?? []; t.push(Date.parse(l.received_at)); by.set(l.channel, t); }
    for (const [c, t] of by) {
      if (t.length < 5) continue;
      const gap = 60 / t.length, quiet = (now - Math.max(...t)) / DAY;
      if (quiet > Math.max(3, gap * 3)) out.push({ tone: "warn", title: `${CHANNELS[c].label} quiet for ${Math.floor(quiet)} days`, detail: `Usually about ${t.length >= 60 ? `${Math.round(t.length / 60)} a day` : `${Math.max(1, Math.round(t.length / 8.6))} a week`}. Check the ads, form or connection.` });
    }
    return out;
  }, [all, inPeriod, range, live, now, client.id]);

  const base = useMemo(() => {
    const q = filter.q.trim().toLowerCase();
    return all.filter((l) => {
      if (filter.channel && l.channel !== filter.channel) return false;
      if (filter.status === "waiting") { if (!waiting(l) || fromCrm(l)) return false; }
      else if (filter.status === "stuck") { if (!((l.status === "contacted" || l.status === "qualified") && now && now - Date.parse(l.status_at) > 7 * DAY)) return false; }
      else if (filter.status.startsWith("q:")) { if ((l.quality ?? "none") !== filter.status.slice(2)) return false; }
      else if (filter.status && l.status !== filter.status) return false;
      if (q && ![l.name, l.email, l.phone, l.message, l.campaign, l.keyword, l.source_label].some((x) => x?.toLowerCase().includes(q))) return false;
      return true;
    }).filter((l) => filter.status === "waiting" || filter.status === "stuck" || filter.q || inRange(l.received_at, range.from, range.to));
  }, [all, filter, range, now]);
  const callCount = useMemo(() => base.filter(isCall).length, [base]);
  const table = useMemo(() => base.filter((l) => (kind === "calls") === isCall(l)), [base, kind]);
  // Business Profile calls: Google gives a daily count only (no caller, time or duration), so each
  // day with calls is one row in Call leads. Hidden when filtering by another channel, status or search.
  const gbpDays = useMemo(() => (filter.channel && filter.channel !== "gbp") || filter.status || filter.q.trim()
    ? [] : daily.filter((d) => d.calls > 0 && inRange(`${d.day}T12:00:00`, range.from, range.to)), [daily, filter, range]);
  const gbpCalls = gbpDays.reduce((s, d) => s + d.calls, 0);
  type CallRow = { lead: LiLead; at: string } | { day: LiDaily; at: string };
  const callRows = useMemo<CallRow[]>(() => kind !== "calls" ? [] : [
    ...table.map((l) => ({ lead: l, at: l.received_at })),
    ...gbpDays.map((d) => ({ day: d, at: new Date(`${d.day}T23:59:59`).toISOString() })),
  ].sort((a, b) => b.at.localeCompare(a.at)), [kind, table, gbpDays]);

  async function patch(l: LiLead, p: { status?: LiStatus; owner?: string | null; contacted?: boolean; quality?: LiQuality | null }) {
    const put = (q: LiQuality | null | undefined) => setLeads((m) => { const n = new Map(m); const x = n.get(l.id); if (x) n.set(l.id, { ...x, quality: q }); return n; });
    if (p.quality !== undefined) put(p.quality); // show it straight away
    const r = await safe(() => changeLiLead(l.id, p));
    if ("error" in r) { if (p.quality !== undefined) put(l.quality); setNotice(r.error); return; }
    setNotice(null);
    poll();
  }

  async function removeLead(l: LiLead) {
    if (!confirm(`Remove ${who(l)}? It disappears from Lead intelligence and its counts.`)) return;
    const r = await safe(() => deleteLiLead(l.id));
    if ("error" in r) { setNotice(r.error); return; }
    setNotice(null);
    setLeads((m) => { const n = new Map(m); n.delete(l.id); return n; });
  }

  function exportCsv() {
    const head = ["Received", "Name", "Email", "Phone", "Channel", "Source", "Campaign", "Keyword", "Page", "Status", "Stage", "Handled by", "First reply", "Value", "Message"];
    const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = table.map((l) => [l.received_at, l.name, l.email, l.phone, CHANNELS[l.channel].label, l.source_label, l.campaign, l.keyword, l.page, l.quality ? LI_QUALITY[l.quality] : "Not marked", l.stage, l.owner ? names.get(l.owner) : "", l.first_reply_at, l.value, l.message].map(cell).join(","));
    const blob = new Blob([[head.map(cell).join(","), ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${client.name} leads.csv`; a.click(); URL.revokeObjectURL(a.href);
  }

  // The dark box's summary: where leads come from, how good they are, calls answered, busiest day.
  // Lead growth: new leads in each day (this/last month), week (90 days), or month / year (all time),
  // with the period before as a dashed line at the same point.
  const growth = useMemo(() => {
    if (!now) return null;
    const { pts, unit } = growthPoints(period, range, now, all.length ? Date.parse(all[all.length - 1].received_at) : now);
    return growthRows(pts, unit, now, !!range.label, (a, b) => all.filter((l) => { const t = Date.parse(l.received_at); return t >= a && t < b; }).length);
  }, [now, range, period, all]);
  const trend = change(inPeriod.length, prev.length, range.label);

  // Sales (online store clients): paid / pending orders in the period, after refunds.
  const sold = useMemo(() => {
    const real = orders.filter((o) => o.status !== "test");
    const cur = new Map<string, number>();
    for (const o of real) if (o.currency) cur.set(o.currency, (cur.get(o.currency) ?? 0) + 1);
    const currency = [...cur].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const sum = (list: LiOrder[]) => list.reduce((t, o) => t + Number(o.total || 0), 0);
    const inP = real.filter((o) => inRange(o.ordered_at, range.from, range.to));
    const paid = inP.filter(orderCounts), prevPaid = range.label ? real.filter((o) => orderCounts(o) && inRange(o.ordered_at, range.prevFrom, range.prevTo)) : [];
    const today = now ? real.filter((o) => orderCounts(o) && isoDay(Date.parse(o.ordered_at)) === isoDay(now)) : [];
    const by = new Map<Channel, LiOrder[]>();
    for (const o of paid) by.set(o.channel, [...(by.get(o.channel) ?? []), o]);
    for (const c of PAID) if (spend?.v[c] && !by.has(c)) by.set(c, []);
    const total = sum(paid);
    const chans = [...by].map(([c, list]) => {
      const rev = sum(list), sp = PAID.includes(c) ? spend?.v[c] ?? null : 0;
      return { c, orders: list.length, revenue: rev, share: total ? rev / total : 0, fromLeads: list.filter((o) => o.lead_id).length, spend: sp, roas: sp ? rev / sp : null, cpo: sp && list.length ? sp / list.length : null };
    }).sort((a, b) => b.revenue - a.revenue);
    const gp = now ? growthPoints(period, range, now, real.length ? Date.parse(real[real.length - 1].ordered_at) : now) : null;
    const g = now && gp ? growthRows(gp.pts, gp.unit, now, !!range.label,
      (a, b) => Math.round(sum(real.filter((o) => { const t = Date.parse(o.ordered_at); return orderCounts(o) && t >= a && t < b; })))) : null;
    return {
      currency, revenue: total, orders: paid.length, avg: paid.length ? total / paid.length : 0,
      trend: change(Math.round(total), Math.round(sum(prevPaid)), range.label), orderTrend: change(paid.length, prevPaid.length, range.label),
      today: { n: today.length, v: sum(today) }, refunds: inP.filter((o) => o.status === "refunded" || o.status === "partly_refunded").length,
      cancelled: inP.filter((o) => o.status === "cancelled" || o.status === "failed").length,
      fromLeads: paid.filter((o) => o.lead_id).length, inPeriod: inP, chans, growth: g,
    };
  }, [orders, range, period, now, spend]);
  const cash = (v: number) => orderMoney(v, sold.currency);
  const problems = alerts.filter((a) => a.tone === "bad");

  // The top cards: this period's online and call leads (Business Profile calls are daily counts from Google).
  const counts = useMemo(() => {
    const calls = inPeriod.filter(isCall).length, gbpCalls = gbp?.calls ?? 0;
    return { online: inPeriod.length - calls, calls: calls + gbpCalls, gbpCalls,
      qualified: inPeriod.filter((l) => l.quality === "qualified").length, unqualified: inPeriod.filter((l) => l.quality === "unqualified").length };
  }, [inPeriod, gbp]);
  const liveAge = checked && now ? Math.max(0, Math.round((now - checked) / 1000)) : null;

  return (
    <>
      <div className="li-bar">
        <span className={`li-badge${liveAge != null && liveAge < 60 ? "" : " is-off"}`}><span className="li-dot" aria-hidden="true" />{liveAge == null ? "Connecting…" : `Live · updated ${liveAge < 2 ? "just now" : `${liveAge} sec ago`}`}</span>
        <label className="li-inline">Period
          <select className="li-input" value={period} onChange={(e) => { setPeriod(e.target.value as Period); setShow(50); }}>
            {Object.entries(PERIODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        {hasStore && (
          <div className="li-kinds li-view" role="tablist" aria-label="Show">
            <button type="button" role="tab" aria-selected={sales} className={sales ? "is-on" : ""} onClick={() => setView("sales")}>Sales</button>
            <button type="button" role="tab" aria-selected={!sales} className={!sales ? "is-on" : ""} onClick={() => setView("leads")}>Leads</button>
          </div>
        )}
        {!clientView && !sales && <button type="button" className="btn-primary" onClick={() => setAdding(true)}>+ Add lead</button>}
      </div>
      {notice && <p className="field-error" role="alert">{notice}</p>}

      {!sales && !all.length && !orders.length && (
        <section className="card li-empty">
          {clientView ? <p><b>No leads yet.</b> New leads show up here as soon as they come in.</p>
            : <p><b>No leads yet.</b> Connect where {client.name}&apos;s leads come from: the website snippet, GoHighLevel or monday.com, Google Ads lead forms, call tracking.</p>}
          {!clientView && <Link href={`/agency/leads/${client.id}/sources`} className="btn-primary">Set up lead sources →</Link>}
        </section>
      )}

      {sales ? (
        <div className="li-kpis">
          <Kpi label="Sales" value={cash(sold.revenue)} sub={sold.trend.text || `${PERIODS[period]} · after refunds`} tone={sold.trend.tone} />
          <Kpi label="Orders" value={String(sold.orders)} sub={sold.orderTrend.text || "Paid and pending"} tone={sold.orderTrend.tone} />
          <Kpi label="Average order" value={sold.orders ? cash(sold.avg) : "–"} sub={PERIODS[period]} tone="flat" />
          <Kpi label="Today" value={cash(sold.today.v)} sub={sold.today.n ? `${sold.today.n} order${sold.today.n === 1 ? "" : "s"}` : "No orders yet today"} tone="flat" />
          <Kpi label="Refunds & cancellations" value={String(sold.refunds + sold.cancelled)} sub={`${sold.refunds} refunded · ${sold.cancelled} cancelled`} tone="flat" />
        </div>
      ) : (
      <div className="li-kpis">
        <Kpi label="Total leads" value={String(counts.online + counts.calls)} sub={`${PERIODS[period]} · online + call leads`} tone="flat" />
        <Kpi label="Today" value={String(stats.today.length)} sub={stats.today.length ? `${stats.today.filter((l) => !isCall(l)).length} online · ${stats.today.filter(isCall).length} calls` : "None yet today"} tone="flat" />
        <Kpi label="Online leads" value={String(counts.online)} sub="Website forms, lead forms and CRM" tone="flat" />
        <Kpi label="Call leads" value={String(counts.calls)} sub={counts.gbpCalls ? `Incl. ${counts.gbpCalls} from Business Profile` : "Google Ads calls and call tracking"} tone="flat" />
        <Kpi label="Qualified leads" value={String(counts.qualified)} sub={`${counts.unqualified} unqualified · ${counts.online + counts.calls - counts.gbpCalls - counts.qualified - counts.unqualified} not marked yet`} tone="good" />
      </div>
      )}

      {problems.length > 0 && !clientView && (
        <ul className="li-problems">
          {problems.map((a, i) => (
            <li key={i}><div><b>{a.title}</b><span>{a.detail}</span></div>{a.action && <button type="button" className="btn-secondary btn-small" onClick={a.action.run}>{a.action.label}</button>}</li>
          ))}
        </ul>
      )}

      <div className="li-row">
        {sales ? (
        <section className="card li-growth">
          <div className="li-sec-head">
            <h2>Sales growth</h2>
            <span className="note">{PERIODS[period]} · sales per {sold.growth?.unit ?? "day"}</span>
          </div>
          <div className="li-growth-top">
            <b>{cash(sold.revenue)}</b>
            <span>
              {sold.trend.text && <span className={`li-growth-trend is-${sold.trend.tone}`}>{sold.trend.text}</span>}
              {sold.growth?.best && <span className="note">Best {sold.growth.unit}: {sold.growth.best.tip} ({cash(sold.growth.best.day)})</span>}
            </span>
          </div>
          {sold.growth && sold.growth.rows.length > 1 ? <GrowthLine g={sold.growth} prevName={range.label} fmt={cash} /> : <p className="note">No sales in this period yet.</p>}
        </section>
        ) : (
        <section className="card li-growth">
          <div className="li-sec-head">
            <h2>Lead growth</h2>
            <span className="note">{PERIODS[period]} · leads per {growth?.unit ?? "day"}</span>
          </div>
          <div className="li-growth-top">
            <b>{inPeriod.length}</b>
            <span>
              {trend.text && <span className={`li-growth-trend is-${trend.tone}`}>{trend.text}</span>}
              {growth?.best && <span className="note">Best {growth.unit}: {growth.best.tip} ({growth.best.day} lead{growth.best.day === 1 ? "" : "s"})</span>}
            </span>
          </div>
          {growth && growth.rows.length > 1 ? <GrowthLine g={growth} prevName={range.label} /> : <p className="note">No leads in this period yet.</p>}
        </section>
        )}

        <section className="card li-feed">
          <div className="li-sec-head"><h2>Live feed</h2><span className="note">New {sales ? "orders" : "leads"} appear here within seconds</span></div>
          {feed.length ? (
            <ul>
              {feed.map(({ l, o }) => l ? (
                <li key={l.id} className={fresh.has(l.id) ? "is-new" : ""}>
                  <span className="li-cdot" style={{ background: CHANNELS[l.channel].color }} aria-hidden="true" />
                  <div className="li-feed-main">
                    <div className="li-feed-top">
                      <button type="button" className="li-linkbtn" onClick={() => setOpen(l)}>{who(l)}</button>
                      <span className="li-chip">{CHANNELS[l.channel].label}</span>
                    </div>
                  </div>
                  <span className="note li-when">{now ? clock(l.received_at, now) : ""}</span>
                </li>
              ) : o && (
                <li key={o.id} className={`li-feed-order${fresh.has(o.id) ? " is-new" : ""}`}>
                  <span className="li-cdot" style={{ background: CHANNELS[o.channel]?.color ?? "#999" }} aria-hidden="true" />
                  <div className="li-feed-main">
                    <div className="li-feed-top">
                      <button type="button" className="li-linkbtn" onClick={() => document.getElementById("li-orders")?.scrollIntoView({ behavior: "smooth" })}>
                        🛍 Order{o.order_number ? ` ${o.order_number.startsWith("#") ? "" : "#"}${o.order_number}` : ""} · {orderMoney(Number(o.total || 0), o.currency)}
                      </button>
                      <span className="li-chip">{CHANNELS[o.channel]?.label ?? "Store"}</span>
                      {o.status !== "paid" && <span className={`li-order-st is-${o.status}`}>{ORDER_STATUS[o.status]}</span>}
                      {o.lead_id && <span className="li-lead-tag">From a lead</span>}
                    </div>
                    <p className="li-feed-msg">{[o.name || o.email, o.items].filter(Boolean).join(" · ") || "Online store order"}</p>
                  </div>
                  <span className="note li-when">{now ? clock(o.ordered_at, now) : ""}</span>
                </li>
              ))}
            </ul>
          ) : <p className="note">Waiting for the first {sales ? "order" : "lead"}…</p>}
        </section>
      </div>

      {sales ? (
        <>
          <section className="card li-score">
            <div className="li-sec-head">
              <div><h2>Sales by channel</h2><p className="note">Which channel brings the sales ({PERIODS[period].toLowerCase()}). Ad spend from Google Ads (Lead sources) and Meta (Monthly reports).</p></div>
            </div>
            {sold.chans.length ? (
              <div className="ag-table-wrap">
                <table className="ag-table li-table">
                  <thead><tr><th>Channel</th><th className="li-right">Orders</th><th className="li-right">Sales</th><th className="li-right">Share</th><th className="li-right">From leads</th><th className="li-right">Ad spend</th><th className="li-right">Return on ad spend</th><th className="li-right">Cost / order</th></tr></thead>
                  <tbody>
                    {sold.chans.map((r) => (
                      <tr key={r.c}>
                        <td><span className="li-chan"><span className="li-sq" style={{ background: CHANNELS[r.c].color }} aria-hidden="true" />{r.c === "other" ? "Other / unknown" : CHANNELS[r.c].label}</span></td>
                        <td className="li-right">{r.orders}</td>
                        <td className="li-right">{cash(r.revenue)}</td>
                        <td className="li-right">{Math.round(r.share * 100)}%</td>
                        <td className="li-right">{r.fromLeads || "–"}</td>
                        <td className="li-right">{r.spend == null ? (spend ? "–" : "…") : r.spend ? money(r.spend) : "–"}</td>
                        <td className="li-right">{r.roas != null ? `${r.roas.toFixed(1)}×` : "–"}</td>
                        <td className="li-right">{r.cpo != null ? money(r.cpo) : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="note li-pad" style={{ paddingTop: 4 }}>No sales in this period yet.</p>}
          </section>
          <LeadIntelOrders orders={sold.inPeriod} title={`Orders · ${PERIODS[period].toLowerCase()}`} bare onRemove={clientView ? undefined : async (o) => {
            const r = await safe(() => trashOrderAction(o.id));
            if ("error" in r) return r.error;
            knownOrders.current.add(o.id);
            setOrders((cur) => cur.filter((x) => x.id !== o.id));
            return null;
          }} />
        </>
      ) : (<>
      <section className="card li-score">
        <div className="li-sec-head">
          <div><h2>Channel scorecard</h2><p className="note">Not just how many leads, but which channel brings paying customers ({PERIODS[period].toLowerCase()}).</p></div>
          <span className="note">Spend from Google Ads (connected on Lead sources) and Meta (Monthly reports)</span>
        </div>
        {channels.length || gbp ? (
          <div className="ag-table-wrap">
            <table className="ag-table li-table">
              <thead><tr><th>Channel</th><th className="li-right">Leads</th><th className="li-right">Won</th><th className="li-right">Win rate</th><th className="li-right">Spend</th><th className="li-right">Cost / lead</th><th className="li-right">Cost / customer</th><th>Verdict</th></tr></thead>
              <tbody>
                {channels.map((r) => (
                  <tr key={r.c}>
                    <td><button type="button" className="li-linkbtn li-chan" onClick={() => { setFilter({ q: "", channel: r.c, status: "" }); document.getElementById("li-all")?.scrollIntoView({ behavior: "smooth" }); }}><span className="li-sq" style={{ background: CHANNELS[r.c].color }} aria-hidden="true" />{CHANNELS[r.c].label}</button></td>
                    <td className="li-right">{r.leads}</td>
                    <td className="li-right">{r.won}</td>
                    <td className="li-right">{pct(r.won, r.leads)}</td>
                    <td className="li-right muted">{r.spend == null ? (spend ? "–" : "…") : r.spend ? money(r.spend) : "–"}</td>
                    <td className="li-right">{r.cpl != null ? money(r.cpl) : "–"}</td>
                    <td className="li-right"><b>{r.cpc != null ? money(r.cpc) : r.spend && !r.won ? "No wins yet" : "–"}</b></td>
                    <td><span className={`li-verdict li-v-${r.verdict.tone}`}>{r.verdict.t}</span></td>
                  </tr>
                ))}
                {gbp && (
                  <tr>
                    <td><span className="li-chan"><span className="li-sq" style={{ background: CHANNELS.gbp.color }} aria-hidden="true" />Google Business Profile</span><div className="note">Counts from Google, up to {new Date(`${gbp.last}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</div></td>
                    <td className="li-right" colSpan={3}>{gbp.calls} call{gbp.calls === 1 ? "" : "s"}</td>
                    <td className="li-right muted">–</td><td className="li-right">–</td><td className="li-right">–</td>
                    <td><span className="li-verdict li-v-free">No ad cost</span></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ) : <p className="note li-pad">No leads in this period yet. They show here by channel as they come in.</p>}
      </section>

      <section className="card li-all" id="li-all">
        <div className="li-sec-head">
          <div className="li-kinds" role="tablist" aria-label="Lead type">
            <button type="button" role="tab" aria-selected={kind === "online"} className={kind === "online" ? "is-on" : ""} onClick={() => { setKind("online"); setShow(50); }}>
              {filter.status === "waiting" ? "Not contacted yet" : filter.status === "stuck" ? "Waiting over 7 days" : "Online leads"} <span>{base.length - callCount}</span>
            </button>
            <button type="button" role="tab" aria-selected={kind === "calls"} className={kind === "calls" ? "is-on" : ""} onClick={() => { setKind("calls"); setShow(50); }}>
              Call leads <span>{callCount + gbpCalls}</span>
            </button>
          </div>
          <div className="li-tools">
            <label className="sr-only" htmlFor="li-q">Search leads</label>
            <input id="li-q" className="li-input" placeholder="Search name, phone, email…" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
            <select className="li-input" aria-label="Channel" value={filter.channel} onChange={(e) => setFilter({ ...filter, channel: e.target.value })}>
              <option value="">All channels</option>
              {Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            <select className="li-input" aria-label="Status" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}>
              <option value="">All statuses</option>
              {Object.entries(LI_QUALITY).map(([k, v]) => <option key={k} value={`q:${k}`}>{v}</option>)}
              <option value="q:none">Not marked yet</option>
              <option value="stuck">Waiting over 7 days</option>
            </select>
            <button type="button" className="btn-secondary" onClick={exportCsv} disabled={!table.length}>Export CSV</button>
          </div>
        </div>
        {kind === "calls" ? (
          <div className="ag-table-wrap">
            <table className="ag-table li-table">
              <colgroup><col style={{ width: "18%" }} /><col style={{ width: "10%" }} /><col style={{ width: "24%" }} /><col style={{ width: "13%" }} /><col style={{ width: "14%" }} /><col style={{ width: "15%" }} />{canManage && <col style={{ width: "6%" }} />}</colgroup>
              <thead><tr><th>Call time</th><th>Duration</th><th>Caller</th><th>Call status</th><th>Call source</th><th>Status</th>{canManage && <th><span className="sr-only">Remove</span></th>}</tr></thead>
              <tbody>
                {callRows.slice(0, show).map((row) => {
                  if ("day" in row) {
                    const d = row.day;
                    return (
                      <tr key={`gbp-${d.day}`} className="li-gbp-row">
                        <td className="li-nowrap">{new Date(`${d.day}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}<div className="note">Business Profile · whole day</div></td>
                        <td className="li-nowrap">–</td>
                        <td><b>{d.calls} call{d.calls > 1 ? "s" : ""}</b><div className="note">Google shares the count only</div></td>
                        <td>–</td>
                        <td>Google Business Profile</td>
                        <td className="muted">–</td>
                        {canManage && <td />}
                      </tr>
                    );
                  }
                  const l = row.lead;
                  const c = callInfo(l);
                  return (
                    <tr key={l.id} className={fresh.has(l.id) ? "is-new" : ""}>
                      <td className="li-nowrap"><button type="button" className="li-linkbtn" onClick={() => setOpen(l)}>{when(l.received_at)}</button><div className="note">{VIA[l.via]}</div></td>
                      <td className="li-nowrap">{c.duration}</td>
                      <td>{l.phone && !l.phone.includes("•") ? <a href={`tel:${l.phone}`}>{c.caller}</a> : c.caller}{l.name && l.phone && <div className="note">{l.phone}</div>}</td>
                      <td><span className={`li-status ${c.status === "Missed" ? "li-s-lost" : c.status === "Received" ? "li-s-won" : "li-s-new"}`}>{c.status}</span></td>
                      <td>{c.source || "–"}</td>
                      <td><QualityPick lead={l} onPick={(q) => patch(l, { quality: q })} /></td>
                      {canManage && <td className="li-right"><RemoveLead lead={l} onRemove={removeLead} /></td>}
                    </tr>
                  );
                })}
                {!callRows.length && <tr><td colSpan={canManage ? 7 : 6} className="muted li-empty-row">No calls in this period. Calls come from Google Ads call details (when the client&apos;s Google Ads account has call ads, call assets or a Google forwarding number), from CallRail, and daily Business Profile call counts.</td></tr>}
              </tbody>
            </table>
            {callRows.length > show && <div className="li-more"><button type="button" className="btn-secondary" onClick={() => setShow(show + 100)}>Show more ({callRows.length - show} left)</button></div>}
          </div>
        ) : table.length ? (
          <div className="ag-table-wrap">
            <table className="ag-table li-table">
              <thead><tr><th>Lead</th><th>Source</th><th>Message</th><th>Status</th><th>Received</th>{canManage && <th><span className="sr-only">Remove</span></th>}</tr></thead>
              <tbody>
                {table.slice(0, show).map((l) => (
                  <tr key={l.id} className={fresh.has(l.id) ? "is-new" : ""}>
                    <td><button type="button" className="li-linkbtn" onClick={() => setOpen(l)}><b>{who(l)}</b></button><div className="note">{[l.email, l.phone].filter(Boolean).join(" · ")}</div></td>
                    <td><span className="li-src"><span className="li-cdot" style={{ background: CHANNELS[l.channel].color }} aria-hidden="true" />{CHANNELS[l.channel].label}</span><div className="note">{VIA[l.via]}</div></td>
                    <td className="li-msg">{l.message ? <Message text={l.message} /> : <span className="muted">–</span>}</td>
                    <td><QualityPick lead={l} onPick={(q) => patch(l, { quality: q })} /></td>
                    <td className="muted li-nowrap">{when(l.received_at)}</td>
                    {canManage && <td className="li-right"><RemoveLead lead={l} onRemove={removeLead} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
            {table.length > show && <div className="li-more"><button type="button" className="btn-secondary" onClick={() => setShow(show + 100)}>Show more ({table.length - show} left)</button></div>}
          </div>
        ) : <p className="note li-pad">No leads match.</p>}
      </section>
      </>)}

      {open && <LeadView lead={leads.get(open.id) ?? open} owner={names} canManage={canManage} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); poll(); }} onRemoved={(id) => { setLeads((m) => { const n = new Map(m); n.delete(id); return n; }); setOpen(null); }} />}
      {adding && <AddLead clientId={client.id} team={team} onClose={() => setAdding(false)} onDone={() => { setAdding(false); poll(); }} />}
    </>
  );
}

const shortPage = (u: string) => { try { const x = new URL(u); return x.pathname === "/" ? x.hostname : x.pathname; } catch { return u; } };

// A form message: two lines, with "Read more" to open the whole of a long one.
function Message({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 110 || text.includes("\n");
  return (
    <>
      <span className={open ? "li-msg-full" : "li-msg-short"}>{text}</span>
      {long && <button type="button" className="li-more-btn" onClick={() => setOpen(!open)}>{open ? "Show less" : "Read more"}</button>}
    </>
  );
}

function RemoveLead({ lead, onRemove }: { lead: LiLead; onRemove: (l: LiLead) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className="btn-secondary btn-small tt-remove li-remove" disabled={busy} aria-label={`Remove ${who(lead)}`}
      onClick={async () => { setBusy(true); await onRemove(lead); setBusy(false); }}>{busy ? "…" : "Remove"}</button>
  );
}

// Qualified / Unqualified, set by hand on every lead.
function QualityPick({ lead: l, onPick }: { lead: LiLead; onPick: (q: LiQuality | null) => void }) {
  const q = l.quality ?? null;
  return (
    <select className={`li-status-pick li-q-${q ?? "none"}`} aria-label={`Is ${who(l)} qualified?`} value={q ?? ""} onChange={(e) => onPick((e.target.value || null) as LiQuality | null)}>
      <option value="">Not marked</option>
      {Object.entries(LI_QUALITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: string }) {
  return (
    <div className="card li-kpi">
      <span className="li-kpi-label">{label}</span>
      <span className="li-kpi-value">{value}</span>
      {sub && <span className={`li-kpi-sub li-${tone}`}>{sub}</span>}
    </div>
  );
}

function LeadView({ lead: l, owner, canManage, onClose, onChanged, onRemoved }: { lead: LiLead; owner: Map<string, string>; canManage: boolean; onClose: () => void; onChanged: () => void; onRemoved: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const facts: [string, string | null][] = [
    ["Email", l.email], ["Phone", l.phone], ["Channel", CHANNELS[l.channel].label], ["Source", l.source_label], ["Came in through", VIA[l.via]],
    ["Campaign", l.campaign], ["Keyword", l.keyword], ["Page", l.page], ["Status", l.quality ? LI_QUALITY[l.quality] : "Not marked"], ["Stage", l.stage],
    ["Handled by", l.owner ? owner.get(l.owner) ?? "–" : "Unassigned"], ["Value", l.value != null ? money(l.value) : null],
    ["Received", when(l.received_at)], ["First reply", l.first_reply_at ? `${when(l.first_reply_at)} (${duration(Date.parse(l.first_reply_at) - Date.parse(l.received_at))})` : "Not yet"],
  ];
  async function run(fn: () => Promise<{ ok: true } | { error: string }>, done: () => void) {
    setBusy(true); setError(null);
    const r = await safe(fn);
    setBusy(false);
    if ("error" in r) setError(r.error); else done();
  }
  return (
    <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="li-lead-title" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ag-form">
        <div className="ag-form-head">
          <h2 id="li-lead-title">{who(l)}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="ag-form-body">
          {l.message && <blockquote className="li-quote">{l.message}</blockquote>}
          {!fromCrm(l) && (
            <label className="li-stage-pick">Stage
              <select className="li-input" value={l.status} disabled={busy} onChange={(e) => run(() => changeLiLead(l.id, { status: e.target.value as LiStatus }), onChanged)}>
                {(Object.keys(LI_STATUS) as LiStatus[]).map((k) => <option key={k} value={k}>{LI_STATUS[k]}</option>)}
              </select>
            </label>
          )}
          <dl className="li-facts">
            {facts.filter(([, v]) => v).map(([k, v]) => (
              <div key={k}><dt>{k}</dt><dd>{k === "Page" && v ? <a href={v} target="_blank" rel="noreferrer">{v}</a> : k === "Email" ? <a href={`mailto:${v}`}>{v}</a> : k === "Phone" ? <a href={`tel:${v}`}>{v}</a> : v}</dd></div>
            ))}
          </dl>
          {Object.keys(l.details ?? {}).length > 0 && (
            <>
              <h3 className="li-h3">Everything they sent</h3>
              <dl className="li-facts">{Object.entries(l.details).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl>
            </>
          )}
          {fromCrm(l) && <p className="note">This lead&apos;s stage comes from {VIA[l.via]}: change it there and it updates here within a few minutes.</p>}
          {error && <p className="field-error" role="alert">{error}</p>}
        </div>
        <div className="ag-form-foot">
          {canManage && <button type="button" className="btn-secondary tt-remove" disabled={busy} onClick={() => { if (confirm(`Remove ${who(l)}? This can't be undone.`)) run(() => deleteLiLead(l.id), () => onRemoved(l.id)); }}>Remove lead</button>}
          {!l.first_reply_at && <button type="button" className="btn-secondary" disabled={busy} onClick={() => run(() => changeLiLead(l.id, { contacted: true }), onChanged)}>Mark contacted</button>}
          <button type="button" className="btn-primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

function AddLead({ clientId, team, onClose, onDone }: { clientId: string; team: Person[]; onClose: () => void; onDone: () => void }) {
  const local = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const [f, setF] = useState({ name: "", email: "", phone: "", channel: "manual", message: "", received_at: local(), owner: "", value: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    const r = await safe(() => addLiLead(clientId, { ...f, received_at: new Date(f.received_at).toISOString(), owner: f.owner || null, value: f.value === "" ? null : Number(f.value) }));
    setBusy(false);
    if ("error" in r) setError(r.error); else onDone();
  }
  return (
    <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="li-addlead-title" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="ag-form" onSubmit={submit} noValidate>
        <div className="ag-form-head">
          <h2 id="li-addlead-title">Add a lead</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="ag-form-body">
          <p className="note">For walk-ins, calls taken directly or referrals. Leads from connected sources come in by themselves.</p>
          <div className="ag-grid">
            <label className="ag-field">Name<input value={f.name} onChange={(e) => set("name", e.target.value)} autoFocus maxLength={160} /></label>
            <label className="ag-field">Where did it come from?
              <select value={f.channel} onChange={(e) => set("channel", e.target.value)}>
                {Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </label>
            <label className="ag-field">Email<input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></label>
            <label className="ag-field">Phone<input value={f.phone} onChange={(e) => set("phone", e.target.value)} /></label>
            <label className="ag-field">Received<input type="datetime-local" value={f.received_at} onChange={(e) => set("received_at", e.target.value)} /></label>
            <label className="ag-field">Handled by
              <select value={f.owner} onChange={(e) => set("owner", e.target.value)}>
                <option value="">Nobody yet</option>
                {team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <label className="ag-field">Value <span className="muted">(optional)</span><input type="number" min={0} step="any" inputMode="decimal" value={f.value} onChange={(e) => set("value", e.target.value)} /></label>
          </div>
          <label className="ag-field">What they asked for <span className="muted">(optional)</span><textarea rows={3} value={f.message} onChange={(e) => set("message", e.target.value)} maxLength={4000} /></label>
          {error && <p className="field-error" role="alert">{error}</p>}
        </div>
        <div className="ag-form-foot">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Adding…" : "Add lead"}</button>
        </div>
      </form>
    </div>
  );
}

// The points of a growth line: each day (this / last month), week (90 days), or month / year (all
// time), with the same point in the period before.
type GPoint = { label: string; tip: string; from: number; to: number; pFrom: number | null; pTo: number | null };
function growthPoints(period: Period, range: ReturnType<typeof periodRange>, now: number, oldestAt: number): { pts: GPoint[]; unit: string } {
  const pts: GPoint[] = [];
  const fmt = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString("en-GB", o);
  let unit = "day";
  if (period === "month" || period === "last_month") {
    const first = new Date(range.from), y = first.getFullYear(), mo = first.getMonth();
    const days = new Date(y, mo + 1, 0).getDate(), prevDays = new Date(y, mo, 0).getDate();
    for (let d = 1; d <= days; d++) {
      const a = +new Date(y, mo, d), b = +new Date(y, mo, d + 1);
      pts.push({ label: String(d), tip: fmt(a, { day: "numeric", month: "short" }), from: a, to: b,
        pFrom: d <= prevDays ? +new Date(y, mo - 1, d) : null, pTo: d <= prevDays ? +new Date(y, mo - 1, d + 1) : null });
    }
  } else if (period === "d90") {
    unit = "week";
    for (let a = range.from; a < now; a += 7 * DAY) pts.push({ label: fmt(a, { day: "numeric", month: "short" }), tip: `Week of ${fmt(a, { day: "numeric", month: "short" })}`, from: a, to: Math.min(a + 7 * DAY, now + 1), pFrom: a - 90 * DAY, pTo: Math.min(a + 7 * DAY, now + 1) - 90 * DAY });
  } else {
    // All time: the last 12 months, month by month; once data goes back more than 12 months, year by year.
    const oldest = new Date(oldestAt), e0 = new Date(now);
    const span = (e0.getFullYear() - oldest.getFullYear()) * 12 + e0.getMonth() - oldest.getMonth() + 1;
    if (span <= 12) {
      unit = "month";
      for (let k = 11; k >= 0; k--) {
        const d = new Date(e0.getFullYear(), e0.getMonth() - k, 1), a = +d;
        pts.push({ label: fmt(a, { month: "short" }), tip: fmt(a, { month: "long", year: "numeric" }), from: a, to: +new Date(d.getFullYear(), d.getMonth() + 1, 1), pFrom: null, pTo: null });
      }
    } else {
      unit = "year";
      for (let yr = oldest.getFullYear(); yr <= e0.getFullYear(); yr++)
        pts.push({ label: String(yr), tip: String(yr), from: +new Date(yr, 0, 1), to: +new Date(yr + 1, 0, 1), pFrom: null, pTo: null });
    }
  }
  return { pts, unit };
}

function growthRows(pts: GPoint[], unit: string, now: number, compare: boolean, value: (a: number, b: number) => number) {
  const rows = pts.map((p) => {
    const future = p.from > now;
    const day = future ? 0 : value(p.from, p.to);
    const pday = p.pFrom != null && p.pTo != null ? value(p.pFrom, p.pTo) : null;
    return { ...p, day, total: future ? null : day, prevTotal: pday };
  });
  // No comparison line when the period before had nothing (it would just lie flat on zero).
  const hasPrev = compare && rows.some((r) => (r.prevTotal ?? 0) > 0);
  const peak = Math.max(1, ...rows.map((r) => Math.max(r.total ?? 0, hasPrev ? r.prevTotal ?? 0 : 0)));
  const best = rows.reduce<(typeof rows)[number] | null>((m, r) => (r.day > (m?.day ?? 0) ? r : m), null);
  return { rows, hasPrev, peak, unit, best, every: Math.max(1, Math.ceil(rows.length / 8)) };
}

const short = (v: number) => (v >= 1_000_000 ? `${+(v / 1_000_000).toFixed(1)}m` : v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : String(v));

// Lead growth line: leads in each day / week / month / year (solid, with a dot per point) and the
// period before at the same point (dashed), with a hover line that shows both.
type GrowthRow = { label: string; tip: string; day: number; total: number | null; prevTotal: number | null };
function GrowthLine({ g, prevName, fmt }: { g: { rows: GrowthRow[]; hasPrev: boolean; peak: number; unit: string; every: number }; prevName: string; fmt?: (v: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  // Drawn at the box's real size (no stretching), so it fills the card without blank space.
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 200 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(200, Math.round(e.contentRect.width)), h: Math.max(140, Math.round(e.contentRect.height)) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const W = size.w, H = size.h, L = fmt ? 44 : 26, R = 8, T = 8, B = 20;
  const n = g.rows.length;
  const raw = Math.max(1, Math.ceil(g.peak / 4));
  const mag = 10 ** Math.max(0, Math.floor(Math.log10(raw)) - (fmt ? 0 : 99));
  const step = fmt ? Math.ceil(raw / mag) * mag : raw; // round money steps (100, 200…)
  const top = step * 4;
  const x = (i: number) => L + (i / Math.max(1, n - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - v / top) * (H - T - B);
  const path = (vals: (number | null)[]) => vals.map((v, i) => (v == null ? null : `${x(i)},${y(v)}`)).filter(Boolean).join(" L");
  const cur = g.rows.map((r) => r.total), prev = g.rows.map((r) => r.prevTotal);
  const lastCur = cur.reduce<number>((m, v, i) => (v != null ? i : m), 0);
  const curLine = path(cur);
  const area = curLine ? `M${x(0)},${y(0)} L${curLine} L${x(lastCur)},${y(0)} Z` : "";
  const h = hover != null ? g.rows[hover] : null;
  function move(e: React.MouseEvent<SVGRectElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * (W - L - R);
    setHover(Math.max(0, Math.min(n - 1, Math.round((px / (W - L - R)) * (n - 1)))));
  }
  return (
    <>
    <div className="li-gl" ref={box}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="li-gl-svg" role="img" aria-label={g.rows.filter((r) => r.total != null).map((r) => `${r.tip}: ${r.total}`).join("; ")}>
        {[0, 1, 2, 3, 4].map((k) => (
          <g key={k}>
            <line x1={L} x2={W - R} y1={y(k * step)} y2={y(k * step)} className="li-gl-grid" />
            <text x={L - 6} y={y(k * step) + 3.5} className="li-gl-ytext" textAnchor="end">{fmt ? short(k * step) : k * step}</text>
          </g>
        ))}
        {g.rows.map((r, i) => (i % g.every === 0 || i === n - 1) && <text key={i} x={x(i)} y={H - 5} className="li-gl-xtext" textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}>{r.label}</text>)}
        {area && <path d={area} className="li-gl-area" />}
        {g.hasPrev && <path d={`M${path(prev)}`} className="li-gl-prev" />}
        {curLine && <path d={`M${curLine}`} className="li-gl-cur" />}
        {cur.map((v, i) => v != null && <circle key={i} cx={x(i)} cy={y(v)} r={n > 40 ? 2.5 : 3.5} className="li-gl-pt" />)}
        {h && (
          <g>
            <line x1={x(hover!)} x2={x(hover!)} y1={T} y2={H - B} className="li-gl-cross" />
            {h.total != null && <circle cx={x(hover!)} cy={y(h.total)} r={4.5} className="li-gl-dot" />}
            {g.hasPrev && h.prevTotal != null && <circle cx={x(hover!)} cy={y(h.prevTotal)} r={4} className="li-gl-pdot" />}
          </g>
        )}
        <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="transparent" onMouseMove={move} onMouseLeave={() => setHover(null)} />
      </svg>
      {h && (
        <div className="li-gl-tip" style={{ left: `clamp(70px, ${x(hover!)}px, calc(100% - 70px))` }}>
          <b>{h.tip}</b>
          {h.total != null ? (fmt ? <span><b>{fmt(h.total)}</b></span> : <span><b>{h.total}</b> lead{h.total === 1 ? "" : "s"}</span>) : <span className="note">Still to come</span>}
          {g.hasPrev && h.prevTotal != null && <span className="note">{prevName.replace(/^./, (c) => c.toUpperCase())}: {fmt ? fmt(h.prevTotal) : h.prevTotal}</span>}
        </div>
      )}
    </div>
      <p className="li-growth-legend">
        <span><i className="li-gl-key-cur" /> Leads per {g.unit}</span>
        {g.hasPrev && <span><i className="li-gl-key-prev" /> {prevName.replace(/^./, (c) => c.toUpperCase())}</span>}
      </p>
    </>
  );
}

