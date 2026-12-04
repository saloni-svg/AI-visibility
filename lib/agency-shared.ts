// Agency dashboard labels and types, safe to use in browser components.

export const CLIENT_STATUS = { active: "Active", on_hold: "On hold", ended: "Ended" } as const;
export const HEALTH = { healthy: "Healthy", attention: "Needs attention", at_risk: "At risk" } as const;
// Saved before migration 0018: read as the matching new option.
export const OLD_HEALTH: Record<string, keyof typeof HEALTH> = { working: "healthy", happy: "healthy" };
export const SERVICES = [
  "SEO", "Local SEO", "AI visibility (GEO)", "Google Ads", "Meta Ads", "Social media", "Content writing",
  "Website design", "Website development", "Email marketing", "Review management", "Branding",
] as const;

export type ClientStatus = keyof typeof CLIENT_STATUS;
export type Health = keyof typeof HEALTH;
export type AgencyClient = {
  id: string; name: string; website: string | null; contact_name: string | null; contact_email: string | null; contact_phone: string | null;
  location: string | null; status: ClientStatus; health: Health; services: string[]; team: string[];
  start_date: string | null; end_date: string | null; notes: string | null;
  created_by: string | null; created_at: string; updated_at: string;
};
export type ClientInput = Omit<AgencyClient, "id" | "created_by" | "created_at" | "updated_at">;
export type TeamMember = { id: string; name: string; email: string; role: string; department?: Department | null };


// ---- Task management ----
export const TASK_STATUS = {
  todo: "To do",
  in_progress: "In progress",
  internal_approval: "Waiting for internal approval",
  client_approval: "Waiting for client approval",
  client_approved: "Client approved",
  need_changes: "Need changes",
  done: "Done",
} as const;
export const DEPARTMENTS = { designing: "Designing", development: "Development", marketing: "Marketing" } as const;

export type TaskStatus = keyof typeof TASK_STATUS;
export type Department = keyof typeof DEPARTMENTS;
export type AgencyTask = {
  id: string; title: string; client_id: string | null; assignee: string | null; department: Department | null;
  due_date: string | null; notes: string | null; status: TaskStatus; status_at: string; status_by: string | null;
  change_note: string | null; created_by: string | null; created_at: string; updated_at: string;
};
export type TaskInput = Pick<AgencyTask, "title" | "client_id" | "assignee" | "department" | "due_date" | "notes">;
export type TaskHistory = { id: string; status: TaskStatus; note: string | null; changed_by: string | null; created_at: string };
