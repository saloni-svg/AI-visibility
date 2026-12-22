import type { AgencyClient } from "./agency-shared";

// Agency health numbers from the client list (no AI, no database): new clients, churn, retention,
// growth and client lifetime, plus a 12-month history. Works in the browser and on the server.
//
// How dates are read:
// - a client starts on its start date (or the day it was added, if there's none);
// - a client churns when it's marked Ended, on its end date (or the day it was last changed);
// - contracts with an end date in the past but still marked Active are NOT counted as churned,
//   they're listed as "overdue" so someone can update them.

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const startOf = (c: AgencyClient) => c.start_date ?? c.created_at.slice(0, 10);
export const churnOf = (c: AgencyClient) => (c.status === "ended" ? c.end_date ?? c.updated_at.slice(0, 10) : null);
const activeOn = (c: AgencyClient, day: string) => startOf(c) <= day && (!churnOf(c) || churnOf(c)! > day);
const months = (from: string, to: string) => Math.max(0, (new Date(to).getTime() - new Date(from).getTime()) / (30.44 * DAY));

export type PeriodStats = {
  days: number; from: string; to: string;
  activeAtStart: number; activeNow: number; newClients: number; churned: number;
  churnRate: number | null; retentionRate: number | null; netGrowth: number; growthRate: number | null;
  newNames: string[]; churnedNames: string[];
  // Every client we had during the period (at its start, or joined in it): average months from
  // start to end date (still with us: to today).
  servedClients: number;
  avgLifetimeMonths: number | null; lifetimeClients: number;
  // Clients that ended in the period: how long they stayed.
  endedLifetimeMonths: number | null;
};
const avgOf = (xs: number[]) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null);
export type MonthRow = { month: string; newClients: number; churned: number; active: number };
export type AgencyMetrics = {
  today: string;
  periods: Record<"30" | "90" | "365", PeriodStats>;
  monthly: MonthRow[];
  avgTenureMonths: number | null;    // current clients: time since they started
  avgLifetimeMonths: number | null;  // ended clients: start to end
  endingSoon: { name: string; end: string; days: number }[];
  overdue: { name: string; end: string }[];
  health: Record<string, number>;    // active and on-hold clients by project status
  byService: { service: string; active: number; ended: number }[];
};

function period(clients: AgencyClient[], days: number, today: string): PeriodStats {
  const from = iso(new Date(new Date(today).getTime() - days * DAY));
  const started = clients.filter((c) => startOf(c) > from && startOf(c) <= today);
  const ended = clients.filter((c) => { const d = churnOf(c); return !!d && d > from && d <= today; });
  const activeAtStart = clients.filter((c) => activeOn(c, from)).length;
  const activeNow = clients.filter((c) => activeOn(c, today)).length;
  // Churn, retention and lifetime: every client we had during the period, the ones we started it
  // with plus the ones that joined (a client can join and leave in the same period).
  const during = clients.filter((c) => activeOn(c, from) || (startOf(c) > from && startOf(c) <= today));
  const lifetime = (c: AgencyClient) => months(startOf(c), churnOf(c) && churnOf(c)! <= today ? churnOf(c)! : today);
  return {
    days, from, to: today, activeAtStart, activeNow, newClients: started.length, churned: ended.length,
    servedClients: during.length,
    // Churn rate = clients lost ÷ new clients won in the period (retention is the rest).
    churnRate: started.length ? ended.length / started.length : null,
    retentionRate: started.length ? Math.max(0, 1 - ended.length / started.length) : null,
    netGrowth: started.length - ended.length,
    growthRate: activeAtStart ? (activeNow - activeAtStart) / activeAtStart : null,
    newNames: started.map((c) => c.name), churnedNames: ended.map((c) => c.name),
    // Avg. client lifetime = 1 ÷ churn rate, in periods, turned into months: (new ÷ churned) × the
    // period's length. No churned clients in the period: no estimate.
    avgLifetimeMonths: started.length && ended.length ? Math.round((started.length / ended.length) * Math.round(days / 30.44) * 10) / 10 : null,
    lifetimeClients: during.length,
    endedLifetimeMonths: avgOf(ended.map(lifetime)),
  };
}

export function agencyMetrics(clients: AgencyClient[], now = new Date()): AgencyMetrics {
  const today = iso(now);
  const monthly: MonthRow[] = [];
  for (let i = 11; i >= 0; i--) {
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
    const a = iso(first), b = iso(last) > today ? today : iso(last);
    monthly.push({
      month: a.slice(0, 7),
      newClients: clients.filter((c) => startOf(c) >= a && startOf(c) <= b).length,
      churned: clients.filter((c) => { const d = churnOf(c); return !!d && d >= a && d <= b; }).length,
      active: clients.filter((c) => activeOn(c, b)).length,
    });
  }
  const current = clients.filter((c) => c.status !== "ended");
  const ended = clients.filter((c) => c.status === "ended");
  const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null);
  const daysTo = (d: string) => Math.round((new Date(d).getTime() - new Date(today).getTime()) / DAY);
  const services = [...new Set(clients.flatMap((c) => c.services))];
  return {
    today,
    periods: { "30": period(clients, 30, today), "90": period(clients, 90, today), "365": period(clients, 365, today) },
    monthly,
    avgTenureMonths: avg(current.map((c) => months(startOf(c), today))),
    avgLifetimeMonths: avg(ended.map((c) => months(startOf(c), churnOf(c)!))),
    endingSoon: current.filter((c) => c.end_date && daysTo(c.end_date) >= 0 && daysTo(c.end_date) <= 60)
      .map((c) => ({ name: c.name, end: c.end_date!, days: daysTo(c.end_date!) })).sort((x, y) => x.days - y.days),
    overdue: current.filter((c) => c.end_date && daysTo(c.end_date) < 0).map((c) => ({ name: c.name, end: c.end_date! })),
    health: current.reduce<Record<string, number>>((m, c) => ({ ...m, [c.health]: (m[c.health] ?? 0) + 1 }), {}),
    byService: services.map((s) => ({
      service: s,
      active: current.filter((c) => c.services.includes(s)).length,
      ended: ended.filter((c) => c.services.includes(s)).length,
    })).sort((x, y) => y.active + y.ended - (x.active + x.ended)),
  };
}
