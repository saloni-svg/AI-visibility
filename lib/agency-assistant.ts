import { claudeChat, hasClaude } from "./claude";
import { assigneesOf, clientsOf, deptName, LEAD_STAGE, STAGE_CHANCE, TASK_STATUS } from "./agency-shared";
import { listClients, teamMembers } from "./agency";
import { agencyMetrics } from "./agency-metrics";
import { listTasks } from "./agency-tasks";
import { listLeads, salesCurrency } from "./agency-sales";
import { KIND_LABEL, prevMonth, reportDigest, type ReportKind } from "./monthly-report";
import { db } from "./supabase";
import { listDepartments } from "./departments";
import type { Profile } from "./users";

// The Agency assistant: the chat bubble on the Agency pages. It answers questions from the same data
// the person can see there: clients (Agency dashboard), tasks (Task management: only the tasks they
// may see), leads (Sales overview: only theirs unless owner or admin) and the monthly reports.

export type ChatTurn = { role: "user" | "assistant"; content: string };

const SYSTEM = `You are the RyzeIQ assistant inside a digital marketing agency's portal. You answer questions about the agency's
clients (Agency dashboard), team tasks (Task management), sales leads (Sales overview) and client monthly reports (Monthly reports).
The data below is everything the person asking is allowed to see, exported just now.

Rules:
- Use only this data. Never invent clients, people, tasks, numbers or dates. If the data can't answer, say so plainly and say what
  would need to be recorded (or which report to generate) so it could.
- Count carefully and give exact numbers and names. When you list things, list all that match (up to about 15, then say how many more).
- "Today" is given in the data; work out overdue, this week, last month etc. from it. Months are calendar months.
- Tasks are late when the due date has passed and the status isn't Done, Waiting for internal approval or Waiting for client approval.
- Sales: conversion rate = won / (won + lost) unless asked otherwise; pipeline = value of open leads; expected revenue = open value
  × stage chance (given). Money is in the given currency.
- Monthly reports: numbers are per client and month, compared with the month before when both exist. Only months that were
  generated are included; say so if a month or section is missing.
- If the person isn't an owner or admin, they only see some tasks and leads: don't claim totals for the whole agency from those.
- Answer in plain, friendly English for a busy agency owner: start with the direct answer, then the key details. Keep it short.
- Format: plain text. Short paragraphs, and "- " at the start of a line for lists. No headings, no tables, no bold or other markdown.`;

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null);
const cut = (s: string | null | undefined, n: number) => (s ? (s.length > n ? `${s.slice(0, n)}…` : s) : null);

async function context(me: Profile) {
  const [{ clients }, team, { tasks }, { leads }, depts] = await Promise.all([listClients(), teamMembers(), listTasks(me), listLeads(me), listDepartments()]);
  const name = new Map(team.map((t) => [t.id, t.name]));
  const clientName = new Map(clients.map((c) => [c.id, c.name]));
  const who = (id: string | null | undefined) => (id ? name.get(id) ?? "someone no longer on the team" : null);
  const manager = me.role === "owner" || me.role === "admin";

  // Monthly reports: every report made, with the numbers of the last 3 months that have reports.
  const { data: rows } = await db().from("monthly_reports").select("client_id, month, kind, data").order("month", { ascending: false }).limit(2000);
  const all = (rows ?? []) as { client_id: string; month: string; kind: ReportKind; data: any }[];
  const recent = [...new Set(all.map((r) => r.month))].sort().reverse().slice(0, 3);
  const made = new Map<string, Set<string>>();
  for (const r of all) {
    const k = `${clientName.get(r.client_id) ?? "Removed client"}|${r.month}`;
    (made.get(k) ?? made.set(k, new Set()).get(k)!).add(KIND_LABEL[r.kind] ?? r.kind);
  }
  const reports = all.filter((r) => recent.includes(r.month)).map((r) => ({
    client: clientName.get(r.client_id) ?? "Removed client", month: r.month, comparedWith: prevMonth(r.month),
    section: KIND_LABEL[r.kind] ?? r.kind, numbers: reportDigest(r.kind, r.data),
  }));

  return {
    today: new Date().toISOString().slice(0, 10),
    askedBy: { name: me.full_name || me.email, role: me.role, department: me.department ? deptName(depts, me.department) : null, seesEverything: manager },
    team: team.map((t) => ({ name: t.name, role: t.role, department: t.department ? deptName(depts, t.department) : null })),
    agencyDashboard: {
      metrics: agencyMetrics(clients),
      clients: clients.map((c) => ({
        name: c.name, website: c.website, location: c.location, status: c.status, projectHealth: c.health, services: c.services,
        team: c.team.map((id) => who(id)), start: c.start_date, end: c.end_date, notes: cut(c.notes, 300), lastUpdated: day(c.updated_at),
      })),
    },
    taskManagement: {
      statuses: TASK_STATUS,
      tasks: tasks.map((t) => ({
        title: t.title, client: clientsOf(t).length ? clientsOf(t).map((id) => clientName.get(id) ?? "Removed client").join(", ") : "Internal", assignedTo: assigneesOf(t).map((id) => who(id)).filter(Boolean).join(", ") || "Not assigned",
        department: t.department ? deptName(depts, t.department) : null, due: t.due_date, status: TASK_STATUS[t.status], statusSince: day(t.status_at),
        statusChangedBy: who(t.status_by), changesNeeded: cut(t.change_note, 400), notes: cut(t.notes, 300),
        files: (t.attachments ?? []).map((f) => f.name), addedBy: who(t.created_by), added: day(t.created_at),
      })),
    },
    salesOverview: {
      currency: salesCurrency(), stages: LEAD_STAGE, stageChance: STAGE_CHANCE,
      leads: leads.map((l) => ({
        name: l.name, contact: l.contact_name, source: l.source, services: l.services, handledBy: who(l.owner), stage: LEAD_STAGE[l.stage],
        value: l.value, received: l.received_on, callDone: day(l.call_at), proposalSent: day(l.proposal_at), won: day(l.won_at), lost: day(l.lost_at),
        lostReason: l.lost_reason, expectedClose: l.expected_close, notes: cut(l.notes, 300),
      })),
    },
    monthlyReports: {
      reportsMade: [...made].map(([k, kinds]) => { const [client, month] = k.split("|"); return { client, month, sections: [...kinds] }; }),
      numbersForMonths: recent,
      sections: reports,
    },
  };
}

export async function askAssistant(me: Profile, history: ChatTurn[]): Promise<string> {
  if (!hasClaude()) throw new Error("The assistant needs ANTHROPIC_API_KEY to be set.");
  const turns = history
    .filter((t) => (t.role === "user" || t.role === "assistant") && typeof t.content === "string" && t.content.trim())
    .slice(-12)
    .map((t) => ({ role: t.role, content: t.content.trim().slice(0, 4000) }));
  while (turns.length && turns[0].role !== "user") turns.shift();
  if (!turns.length || turns[turns.length - 1].role !== "user") throw new Error("Type a question first.");
  let data = JSON.stringify(await context(me));
  if (data.length > 600_000) data = `${data.slice(0, 600_000)}… (cut: too much data)`;
  const { text } = await claudeChat({ system: SYSTEM, context: `Agency data (JSON):\n${data}`, messages: turns, effort: "medium", maxTokens: 3000 });
  return text || "Sorry, I couldn't put an answer together. Try asking another way.";
}
