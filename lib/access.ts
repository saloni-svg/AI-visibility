// Who can open which part of RyzeIQ. Owners and admins: everything. Users, by department:
//   Marketing:  everything except the Agency dashboard and Sales overview
//   Sales:      Task management and Sales overview
//   Others (Designing, Development, any new department, or none): Task management only
// Profile and sign-in pages are open to everyone. Used by the left menu and by the dashboard
// layout (which sends anyone else to their own start page).
export type Who = { role?: string | null; department?: string | null };

const isManager = (w: Who) => w.role === "owner" || w.role === "admin";
type Area = "dashboard" | "tasks" | "sales" | "open" | "marketing";

function area(path: string): Area {
  if (path === "/agency" || path === "/agency/") return "dashboard";
  if (path.startsWith("/agency/tasks")) return "tasks";
  if (path.startsWith("/agency/sales")) return "sales";
  if (path.startsWith("/profile")) return "open";
  return "marketing"; // Lead intelligence, Monthly reports, AI, SEO, Brand, Agents, Monitor
}

export function canOpen(w: Who, path: string): boolean {
  if (isManager(w)) return true;
  const a = area(path);
  if (a === "open" || a === "tasks") return true;
  if (a === "dashboard") return false;
  if (a === "sales") return w.department === "sales";
  return w.department === "marketing";
}

// Where someone lands when they open a page they can't see (or the home page).
export const homeFor = (w: Who) => (canOpen(w, "/") ? "/" : "/agency/tasks");
