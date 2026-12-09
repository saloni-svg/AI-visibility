import { db } from "./supabase";

// Monthly reports › Lead analysis: a client's leads for a month from GoHighLevel (a sub-account,
// through its Private Integration token) or monday.com (a board, through the account's API token).
// Connections are saved in lead_sources (migration 0027). Both are read into the same simple shape
// (date, source, stage, open/won/lost, value) and counted the same way.

const SETUP = "Run supabase/migrations/0027_lead_analysis.sql in the Supabase SQL editor to use Lead analysis.";
const GHL = "https://services.leadconnectorhq.com";
const MONDAY = "https://api.monday.com/v2";

export type LeadProvider = "ghl" | "monday";
type Conn = { id: string; provider: LeadProvider; name: string; token: string; location_id: string | null };
export type LeadConnection = { id: string; provider: LeadProvider; name: string };

async function connections(): Promise<Conn[]> {
  const { data, error } = await db().from("lead_sources").select("id, provider, name, token, location_id").order("created_at");
  if (error) return []; // migration 0027 not run yet
  return (data ?? []) as Conn[];
}

export async function leadConnections(): Promise<LeadConnection[]> {
  return (await connections()).map(({ id, provider, name }) => ({ id, provider, name }));
}

// ---- GoHighLevel ----
async function ghl(c: Pick<Conn, "token">, path: string, init?: { method?: string; body?: unknown }): Promise<any> {
  const res = await fetch(`${GHL}${path}`, {
    method: init?.method ?? "GET",
    headers: { Authorization: `Bearer ${c.token}`, Version: "2021-07-28", Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}) },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = Array.isArray(data?.message) ? data.message.join(", ") : data?.message ?? data?.error ?? `HTTP ${res.status}`;
    if (res.status === 401) throw new Error(`GoHighLevel didn't accept the key (${msg}). Make a new Private Integration key in the sub-account and connect again.`);
    if (res.status === 403) throw new Error(`GoHighLevel: ${msg}. Give the Private Integration the scopes contacts.readonly, opportunities.readonly and locations.readonly.`);
    throw new Error(`GoHighLevel: ${msg}`);
  }
  return data;
}

// ---- monday.com ----
async function monday(c: Pick<Conn, "token">, query: string, variables?: Record<string, unknown>): Promise<any> {
  const res = await fetch(MONDAY, {
    method: "POST",
    headers: { Authorization: c.token, "Content-Type": "application/json", "API-Version": "2025-04" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30_000),
  });
  const data: any = await res.json().catch(() => ({}));
  const err = data?.errors?.[0]?.message ?? data?.error_message ?? (res.ok ? null : `HTTP ${res.status}`);
  if (err) throw new Error(res.status === 401 ? "monday.com didn't accept the token. Copy it again from monday.com → Developers → My access tokens." : `monday.com: ${err}`);
  return data.data;
}

// Checks the key works, then saves the connection.
export async function connectLeadSource(by: string, input: { provider: LeadProvider; token: string; locationId?: string; name?: string }) {
  return (await connectLeadSourceWithId(by, input)).name;
}

// Same, also giving the new connection's id (Lead intelligence selects it straight away).
export async function connectLeadSourceWithId(by: string, input: { provider: LeadProvider; token: string; locationId?: string; name?: string }): Promise<{ id: string; name: string }> {
  const token = input.token.trim();
  if (token.length < 10) throw new Error("Paste the key first.");
  let name = (input.name ?? "").trim().slice(0, 120);
  let location: string | null = null;
  if (input.provider === "ghl") {
    location = (input.locationId ?? "").trim();
    if (!/^[A-Za-z0-9]{8,40}$/.test(location)) throw new Error("Enter the sub-account's Location ID (Settings → Business Profile in GoHighLevel).");
    await ghl({ token }, `/opportunities/pipelines?locationId=${encodeURIComponent(location)}`);
    if (!name) name = (await ghl({ token }, `/locations/${location}`).catch(() => null))?.location?.name ?? "";
    if (!name) throw new Error("Couldn't read the sub-account's name. Type the client's name too.");
  } else {
    const me = await monday({ token }, "query { me { name account { name } } }");
    if (!name) name = me?.me?.account?.name ?? me?.me?.name ?? "monday.com";
  }
  const { data, error } = await db().from("lead_sources").insert({ provider: input.provider, name, token, location_id: location, created_by: by }).select("id").single();
  if (error) throw new Error(/lead_sources/.test(error.message) ? SETUP : error.message);
  return { id: data.id as string, name };
}

export async function disconnectLeadSource(id: string) {
  const { error } = await db().from("lead_sources").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// What a client's Lead analysis section can be pointed at: each GoHighLevel sub-account, and every
// board of each connected monday.com account.
export async function leadOptions(): Promise<{ list: { id: string; name: string }[]; errors: string[] }> {
  const all = await connections();
  const errors: string[] = [];
  const parts = await Promise.all(all.map(async (c) => {
    if (c.provider === "ghl") return [{ id: `ghl:${c.id}`, name: `GoHighLevel · ${c.name}` }];
    try {
      const boards = await mondayBoards(c);
      const out: { id: string; name: string }[] = [];
      // A whole workspace, or a folder, counts the leads of all its boards together (each board is a stage).
      const spaces = new Map<string, { name: string; n: number }>();
      const folders = new Map<string, number>();
      for (const b of boards) {
        if (b.workspace?.id) { const w = spaces.get(String(b.workspace.id)) ?? { name: b.workspace.name ?? "Workspace", n: 0 }; w.n++; spaces.set(String(b.workspace.id), w); }
        if (b.board_folder_id) folders.set(String(b.board_folder_id), (folders.get(String(b.board_folder_id)) ?? 0) + 1);
      }
      for (const [id, w] of spaces) if (w.n > 1) out.push({ id: `monday:${c.id}:ws-${id}`, name: `monday.com · ${w.name} – whole workspace (${w.n} boards)` });
      const names = await mondayFolderNames(c, [...spaces.keys()]).catch(() => new Map<string, string>());
      for (const [id, n] of folders) if (n > 1 && names.has(id)) out.push({ id: `monday:${c.id}:folder-${id}`, name: `monday.com · ${names.get(id)} – folder (${n} boards)` });
      for (const b of boards) out.push({ id: `monday:${c.id}:${b.id}`, name: `monday.com · ${b.name}${b.workspace?.name ? ` (${b.workspace.name})` : ""}` });
      return out;
    } catch (e) { errors.push(`${c.name}: ${(e as Error).message}`); return []; }
  }));
  return { list: parts.flat(), errors };
}

type MBoard = { id: string; name: string; type?: string; board_folder_id?: string | null; workspace?: { id: string; name: string } | null };
async function mondayBoards(c: Pick<Conn, "token">): Promise<MBoard[]> {
  const d = await monday(c, "query { boards(limit: 500, state: active, order_by: used_at) { id name type board_folder_id workspace { id name } } }");
  return ((d?.boards ?? []) as MBoard[]).filter((b) => !b.type || b.type === "board");
}
async function mondayFolderNames(c: Pick<Conn, "token">, workspaces: string[]): Promise<Map<string, string>> {
  if (!workspaces.length) return new Map();
  const d = await monday(c, "query ($w: [ID]) { folders(workspace_ids: $w, limit: 100) { id name } }", { w: workspaces });
  return new Map(((d?.folders ?? []) as { id: string; name: string }[]).map((f) => [String(f.id), f.name]));
}

// ---- The month's leads ----
type Lead = { date: string; source: string; stage: string; status: "open" | "won" | "lost"; value: number; id?: string; name?: string; email?: string; phone?: string; at?: string };
export type LeadTotals = { leads: number; won: number; lost: number; open: number; pipeline: number; wonValue: number };
export type LeadsReport = {
  provider: LeadProvider; sourceName: string; month: string; prev: string;
  totals: { cur: LeadTotals; prev: LeadTotals };
  daily: { cur: { date: string; leads: number }[]; prev: { date: string; leads: number }[] };
  sources: { name: string; leads: number; won: number; prev: number }[];
  stages: { name: string; count: number }[];
  hasValue: boolean;
  problems: string[];
};

const range = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
};
const usDate = (iso: string) => `${iso.slice(5, 7)}-${iso.slice(8, 10)}-${iso.slice(0, 4)}`;
const num = (v: unknown) => { const x = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^0-9.-]/g, "")); return Number.isFinite(x) ? x : 0; };

// GoHighLevel: opportunities give the stages, won/lost and values; new contacts give the lead count
// and sources (when the key may read contacts; otherwise opportunities are counted as the leads).
async function ghlLeads(c: Conn, from: string, to: string, problems: string[]): Promise<{ leads: Lead[]; contacts: { date: string; source: string }[] | null }> {
  const loc = c.location_id!;
  const pipes = await ghl(c, `/opportunities/pipelines?locationId=${loc}`);
  const stageName = new Map<string, string>();
  for (const p of pipes?.pipelines ?? []) for (const s of p.stages ?? []) stageName.set(s.id, (pipes.pipelines.length > 1 ? `${s.name} (${p.name})` : s.name));
  const opps: any[] = [];
  for (let page = 1; page <= 100; page++) {
    const r = await ghl(c, `/opportunities/search?location_id=${loc}&date=${usDate(from)}&endDate=${usDate(to)}&limit=100&page=${page}&order=added_asc`);
    const list = r?.opportunities ?? [];
    opps.push(...list);
    if (list.length < 100) break;
  }
  const leads: Lead[] = opps.map((o): Lead => ({
    date: String(o.createdAt ?? "").slice(0, 10),
    source: String(o.source || o.contact?.source || "").trim() || "Not set",
    stage: stageName.get(o.pipelineStageId) ?? "Unknown stage",
    status: o.status === "won" ? "won" : o.status === "lost" || o.status === "abandoned" ? "lost" : "open",
    value: num(o.monetaryValue),
  })).filter((l) => l.date >= from && l.date <= to);
  let contacts: { date: string; source: string }[] | null = [];
  try {
    for (let page = 1; page <= 20; page++) {
      const r = await ghl(c, "/contacts/search", { method: "POST", body: {
        locationId: loc, page, pageLimit: 500,
        filters: [{ field: "dateAdded", operator: "range", value: { gte: `${from}T00:00:00.000Z`, lte: `${to}T23:59:59.999Z` } }],
        sort: [{ field: "dateAdded", direction: "asc" }],
      } });
      const list = r?.contacts ?? [];
      contacts.push(...list.map((x: any) => ({ date: String(x.dateAdded ?? "").slice(0, 10), source: String(x.source ?? "").trim() || "Not set" })));
      if (list.length < 500) break;
    }
  } catch (e) {
    contacts = null;
    problems.push(`New contacts couldn't be read, so opportunities are counted as leads (${(e as Error).message}).`);
  }
  return { leads, contacts };
}

// monday.com: every item on the board is a lead. Columns are found by their type and title: the
// status column (stage), a source column, a numbers column for the value and a date column.
const WON = /\b(won|closed won|close|converted|sold|sale|signed|booked|client|customer|deal|paid|success|hired)/i;
const LOST = /\b(lost|closed lost|dead|junk|spam|not interested|disqualified|unqualified|cancel|rejected|no show|invalid|hire other|hired other|hired someone|went with|other vendor|competitor)/i;
// Not decided yet ("Pending Close", "Awaiting signature", "Follow up"): still open, whatever else it says.
const NOT_YET = /\b(pending|awaiting|waiting|likely|potential|to close|about to|follow|negotiat|proposal|quote sent|in progress|scheduled)/i;
const classify = (t: string): "open" | "won" | "lost" => (!t || NOT_YET.test(t) ? "open" : LOST.test(t) ? "lost" : WON.test(t) ? "won" : "open");
// boardIsStage: when several boards are counted together (a workspace or folder), each board is a
// stage of the funnel ("1- New Leads", "2026- Closes", "3-Unqualified"…) and its name says won or lost.
async function mondayLeads(c: Conn, board: string, from: string, to: string, boardIsStage = false): Promise<{ leads: Lead[]; name: string }> {
  const FIELDS = "id name created_at group { title } column_values { id type text }";
  const first = await monday(c, `query ($b: [ID!]) { boards(ids: $b) { name columns { id title type } items_page(limit: 500) { cursor items { ${FIELDS} } } } }`, { b: [board] });
  const b = first?.boards?.[0];
  if (!b) throw new Error("monday.com board not found. Choose the board again.");
  const cols = (b.columns ?? []) as { id: string; title: string; type: string }[];
  const find = (types: string[], title?: RegExp) => (title ? cols.find((x) => types.includes(x.type) && title.test(x.title)) : null) ?? (title ? null : cols.find((x) => types.includes(x.type)));
  const SRC = /source|channel|platform|origin|medium|came from|how did/i;
  const statusCol = find(["status"], /^(status|stage|lead status|contact status|deal stage|pipeline|lead stage)$/i)
    ?? cols.find((x) => x.type === "status" && /status|stage|pipeline/i.test(x.title) && !SRC.test(x.title)) ?? null;
  const sourceCol = find(["status", "dropdown", "text"], /source|channel|platform|origin|medium|came from|how did/i);
  const valueCol = find(["numbers"], /value|amount|deal|budget|revenue|price|worth|size/i);
  const dateCol = find(["date"], /added|received|created|lead date|enquiry|inquiry|submitted/i) ?? find(["date"], /date/i);
  const items: any[] = [...(b.items_page?.items ?? [])];
  let cursor: string | null = b.items_page?.cursor ?? null;
  for (let i = 0; cursor && i < 40; i++) {
    const r = await monday(c, `query ($c: String!) { next_items_page(limit: 500, cursor: $c) { cursor items { ${FIELDS} } } }`, { c: cursor });
    items.push(...(r?.next_items_page?.items ?? []));
    cursor = r?.next_items_page?.cursor ?? null;
  }
  const text = (it: any, col?: { id: string } | null) => (col ? String(it.column_values?.find((v: any) => v.id === col.id)?.text ?? "").trim() : "");
  const boardName = String(b.name ?? "");
  const boardSays = classify(boardName) === "open" ? null : classify(boardName);
  const leads: Lead[] = items.map((it) => {
    const status = text(it, statusCol) || String(it.group?.title ?? "") || "No status";
    const stage = boardIsStage ? boardName : status;
    const d = text(it, dateCol).slice(0, 10);
    const at = String(it.created_at ?? "");
    return {
      id: String(it.id), name: String(it.name ?? ""), at: /^\d{4}-\d{2}-\d{2}$/.test(d) && d !== at.slice(0, 10) ? `${d}T12:00:00Z` : at,
      email: text(it, cols.find((x) => x.type === "email")), phone: text(it, cols.find((x) => x.type === "phone")),
      date: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : at.slice(0, 10),
      source: text(it, sourceCol) || "Not set",
      stage,
      status: boardIsStage && boardSays ? boardSays : classify(status),
      value: num(text(it, valueCol)),
    } as Lead;
  }).filter((l) => l.date >= from && l.date <= to);
  return { leads, name: String(b.name ?? "monday.com") };
}

const totals = (l: Lead[], count?: number): LeadTotals => ({
  leads: count ?? l.length, won: l.filter((x) => x.status === "won").length, lost: l.filter((x) => x.status === "lost").length,
  open: l.filter((x) => x.status === "open").length,
  pipeline: l.filter((x) => x.status === "open").reduce((s, x) => s + x.value, 0), wonValue: l.filter((x) => x.status === "won").reduce((s, x) => s + x.value, 0),
});
const perDay = (dates: string[]) => {
  const m = new Map<string, number>();
  for (const d of dates) m.set(d, (m.get(d) ?? 0) + 1);
  return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([date, leads]) => ({ date, leads }));
};

// A monday.com board, or every board of a workspace or folder counted together.
async function mondayAll(c: Conn, board: string | undefined, from: string, to: string, problems: string[]): Promise<{ leads: Lead[]; sourceName: string }> {
  if (!board) throw new Error("Choose the client's monday.com board.");
  const group = board.match(/^(ws|folder)-(\d+)$/);
  if (!group) {
    const r = await mondayLeads(c, board, from, to);
    return { leads: r.leads, sourceName: `${r.name} (${c.name})` };
  }
  const boards = (await mondayBoards(c)).filter((b) => (group[1] === "ws" ? String(b.workspace?.id) === group[2] : String(b.board_folder_id) === group[2]));
  if (!boards.length) throw new Error("No boards found in that monday.com workspace or folder any more. Choose it again.");
  const leads: Lead[] = [];
  for (const b of boards) {
    try { leads.push(...(await mondayLeads(c, b.id, from, to, true)).leads); }
    catch (e) { problems.push(`${b.name}: ${(e as Error).message}`); }
  }
  const label = group[1] === "ws" ? boards[0].workspace?.name ?? "Workspace" : (await mondayFolderNames(c, [...new Set(boards.map((b) => String(b.workspace?.id ?? "")).filter(Boolean))]).catch(() => new Map())).get(group[2]) ?? "Folder";
  return { leads, sourceName: `${label}: ${boards.map((b) => b.name).join(", ")}` };
}

export async function buildLeadsReport(account: string, month: string, prevMonth: string): Promise<LeadsReport> {
  const [provider, connId, board] = account.split(":");
  const c = (await connections()).find((x) => x.id === connId && x.provider === provider);
  if (!c) throw new Error("This lead source isn't connected any more. Connect it again at the top of Monthly reports and choose it for the client.");
  const cur = range(month), prev = range(prevMonth);
  const problems: string[] = [];
  let all: Lead[], contacts: { date: string; source: string }[] | null = null, sourceName = c.name;
  if (provider === "ghl") {
    const r = await ghlLeads(c, prev.from, cur.to, problems);
    all = r.leads; contacts = r.contacts;
  } else {
    const r = await mondayAll(c, board, prev.from, cur.to, problems);
    all = r.leads; sourceName = r.sourceName;
  }
  const inCur = (d: string) => d >= cur.from && d <= cur.to, inPrev = (d: string) => d >= prev.from && d <= prev.to;
  const lc = all.filter((l) => inCur(l.date)), lp = all.filter((l) => inPrev(l.date));
  const cc = contacts?.filter((x) => inCur(x.date)), cp = contacts?.filter((x) => inPrev(x.date));
  // Lead sources: from new contacts (GoHighLevel) or the leads themselves, with this month's wins.
  const srcCur = cc ?? lc, srcPrev = cp ?? lp;
  const names = new Map<string, { name: string; leads: number; won: number; prev: number }>();
  const row = (s: string) => { const k = s.toLowerCase(); const r = names.get(k) ?? { name: s, leads: 0, won: 0, prev: 0 }; names.set(k, r); return r; };
  for (const x of srcCur) row(x.source).leads++;
  for (const x of srcPrev) row(x.source).prev++;
  for (const x of lc) if (x.status === "won") row(x.source).won++;
  const stages = new Map<string, number>();
  for (const x of lc) stages.set(x.stage, (stages.get(x.stage) ?? 0) + 1);
  return {
    provider: provider as LeadProvider, sourceName, month, prev: prevMonth,
    totals: { cur: totals(lc, cc?.length), prev: totals(lp, cp?.length) },
    daily: { cur: perDay(srcCur.map((x) => x.date)), prev: perDay(srcPrev.map((x) => x.date)) },
    sources: [...names.values()].filter((s) => s.leads || s.prev || s.won).sort((a, b) => b.leads - a.leads || b.prev - a.prev).slice(0, 15),
    stages: [...stages].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 15),
    hasValue: all.some((l) => l.value > 0),
    problems,
  };
}

// ---- Lead intelligence: one record per lead ----
export type CrmLead = { id: string; name: string; email: string; phone: string; source: string; stage: string; status: "open" | "won" | "lost"; value: number; at: string };

// Every lead added since `from` (YYYY-MM-DD) in the GoHighLevel sub-account or monday.com board /
// workspace / folder, with its current stage.
export async function crmLeadRecords(account: string, from: string): Promise<{ leads: CrmLead[]; problems: string[] }> {
  const [provider, connId, board] = account.split(":");
  const c = (await connections()).find((x) => x.id === connId && x.provider === provider);
  if (!c) throw new Error("This GoHighLevel / monday.com connection was removed. Choose it again.");
  const to = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const problems: string[] = [];
  if (provider === "monday") {
    const r = await mondayAll(c, board, from, to, problems);
    return { leads: r.leads.filter((l) => l.id).map((l) => ({ id: l.id!, name: l.name ?? "", email: l.email ?? "", phone: l.phone ?? "", source: l.source, stage: l.stage, status: l.status, value: l.value, at: l.at || `${l.date}T12:00:00Z` })), problems };
  }
  const loc = c.location_id!;
  const contacts: any[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = await ghl(c, "/contacts/search", { method: "POST", body: {
      locationId: loc, page, pageLimit: 500,
      filters: [{ field: "dateAdded", operator: "range", value: { gte: `${from}T00:00:00.000Z`, lte: `${to}T23:59:59.999Z` } }],
      sort: [{ field: "dateAdded", direction: "desc" }],
    } });
    const list = r?.contacts ?? [];
    contacts.push(...list);
    if (list.length < 500) break;
  }
  // Each contact's opportunity gives its stage, won / lost and value.
  const opp = new Map<string, { stage: string; status: "open" | "won" | "lost"; value: number }>();
  try {
    const pipes = await ghl(c, `/opportunities/pipelines?locationId=${loc}`);
    const stageName = new Map<string, string>();
    for (const p of pipes?.pipelines ?? []) for (const s of p.stages ?? []) stageName.set(s.id, s.name);
    for (let page = 1; page <= 50; page++) {
      const r = await ghl(c, `/opportunities/search?location_id=${loc}&date=${usDate(from)}&endDate=${usDate(to)}&limit=100&page=${page}`);
      const list = r?.opportunities ?? [];
      for (const o of list) {
        const id = o.contactId ?? o.contact?.id;
        if (id) opp.set(id, { stage: stageName.get(o.pipelineStageId) ?? "", status: o.status === "won" ? "won" : o.status === "lost" || o.status === "abandoned" ? "lost" : "open", value: num(o.monetaryValue) });
      }
      if (list.length < 100) break;
    }
  } catch (e) { problems.push(`Stages couldn't be read (${(e as Error).message}).`); }
  const leads = contacts.map((x): CrmLead => {
    const o = opp.get(x.id);
    const name = String(x.contactName || [x.firstName, x.lastName].filter(Boolean).join(" ") || x.companyName || "").trim();
    return {
      id: String(x.id), name, email: String(x.email ?? ""), phone: String(x.phone ?? ""),
      source: String(x.source || x.attributionSource?.sessionSource || x.attributionSource?.medium || "").trim(),
      stage: o?.stage ?? "", status: o?.status ?? "open", value: o?.value ?? 0, at: String(x.dateAdded ?? new Date().toISOString()),
    };
  });
  return { leads, problems };
}
