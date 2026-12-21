// Who can open which part of RyzeIQ. Owners and admins: everything. Users, by department:
//   Marketing:  everything except the Agency dashboard and Sales overview
//   Sales:      Task management and Sales overview
//   Others (Designing, Development, any new department, or none): Task management only
// Profile and sign-in pages are open to everyone. Used by the left menu and by the dashboard
// layout (which sends anyone else to their own start page).
export type Who = { role?: string | null; department?: string | null };
// Account managers also open Client overview (only the clients chosen for them).

const isManager = (w: Who) => w.role === "owner" || w.role === "admin";
type Area = "dashboard" | "clients" | "tasks" | "sales" | "open" | "marketing";

function area(path: string): Area {
  if (path === "/agency" || path === "/agency/") return "dashboard";
  if (path.startsWith("/agency/clients")) return "clients";
  if (path.startsWith("/agency/tasks")) return "tasks";
  if (path.startsWith("/agency/sales")) return "sales";
  if (path.startsWith("/profile") || path.startsWith("/agency/meeting-details")) return "open"; // Meeting details: meetings shared with me
  return "marketing"; // Lead intelligence, Monthly reports, AI, SEO, Brand, Agents, Monitor
}

export function canOpen(w: Who, path: string): boolean {
  const a = area(path);
  // Meetings (Fathom): the owner (everyone's meetings) and account managers (their own) only.
  if (path.startsWith("/agency/meetings")) return w.role === "owner" || w.role === "account_manager";
  // Meeting details: meetings shared with me. Account managers see those under Meetings › All instead.
  if (path.startsWith("/agency/meeting-details")) return w.role !== "account_manager";
  if (a === "clients") return w.role === "account_manager" || isManager(w); // owners and admins: every client
  // Account managers: Monthly reports and Lead intelligence, for their own clients only.
  if (w.role === "account_manager" && (path.startsWith("/monthly-reports") || path.startsWith("/agency/leads"))) return true;
  if (isManager(w)) return true;
  if (a === "open" || a === "tasks") return true;
  if (a === "dashboard") return false;
  if (a === "sales") return w.department === "sales";
  return w.department === "marketing";
}

// Where someone starts when they open the portal or sign in (and lands on a page they can't see):
// owners and admins the Agency dashboard, account managers Client overview, Marketing the
// Visibility overview, everyone else Task management.
export const homeFor = (w: Who) =>
  isManager(w) ? "/agency" : w.role === "account_manager" ? "/agency/clients" : canOpen(w, "/") ? "/" : "/agency/tasks";
