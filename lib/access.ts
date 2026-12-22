// Who can open which part of RyzeIQ. Owners and admins: everything. Users, by department:
//   Marketing:  everything except the Agency dashboard and Sales overview
//   Sales:      Task management and Sales overview
//   Others (Designing, Development, any new department, or none): Task management only
//   Everyone: Client overview (team members see only the clients shared with them)
// Profile and sign-in pages are open to everyone. Used by the left menu and by the dashboard
// layout (which sends anyone else to their own start page).
export type Who = { role?: string | null; department?: string | null };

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
  // Client logins: only their Client dashboard. Staff never open it.
  if (w.role === "client") return path.startsWith("/client-dashboard");
  if (path.startsWith("/client-dashboard")) return false;
  const a = area(path);
  // Meetings (Fathom): the owner (everyone's meetings) and account managers (their own) only.
  if (path.startsWith("/agency/meetings")) return w.role === "owner" || w.role === "account_manager";
  // Meeting details: meetings shared with me. Not for account managers (Meetings › All) or the owner (sees every meeting in Meetings).
  if (path.startsWith("/agency/meeting-details")) return w.role !== "account_manager" && w.role !== "owner";
  // AI voice agent (Vapi calls): owners, admins and account managers.
  if (path.startsWith("/voice-agent")) return isManager(w) || w.role === "account_manager";
  if (a === "clients") return true; // Client overview: everyone (team members see only clients shared with them)
  // Account managers: Monthly reports and Lead intelligence, for their own clients only.
  if (w.role === "account_manager" && (path.startsWith("/monthly-reports") || path.startsWith("/agency/leads"))) return true;
  if (isManager(w)) return true;
  if (a === "open" || a === "tasks") return true;
  if (a === "dashboard") return false;
  if (a === "sales") return w.department === "sales";
  return w.department === "marketing";
}

// Where someone starts when they open the portal or sign in (and lands on a page they can't see):
// owners and admins the Agency dashboard, everyone else Client overview.
export const homeFor = (w: Who) => (w.role === "client" ? "/client-dashboard" : isManager(w) ? "/agency" : "/agency/clients");
