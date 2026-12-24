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
// The owner can add more (lib/departments.ts); these three are the starting set.
export type Department = string;
export type Departments = Record<string, string>;
export const deptName = (d: Departments, k: string | null | undefined) => (k ? d[k] ?? k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : "");
export type AgencyTask = {
  id: string; title: string; client_id: string | null; assignee: string | null; department: Department | null;
  due_date: string | null; notes: string | null; status: TaskStatus; status_at: string; status_by: string | null;
  change_note: string | null; created_by: string | null; created_at: string; updated_at: string;
  attachments?: TaskFile[]; // migration 0028
  assignees?: string[]; // migration 0040: everyone the task is assigned to
  client_ids?: string[]; // migration 0041: every client the task is for
};
// Everyone a task is assigned to (before migration 0040: just "assignee").
export const assigneesOf = (t: Pick<AgencyTask, "assignee" | "assignees">): string[] => (t.assignees?.length ? t.assignees : t.assignee ? [t.assignee] : []);
// Every client a task is for (before migration 0041: just "client_id").
export const clientsOf = (t: Pick<AgencyTask, "client_id" | "client_ids">): string[] => (t.client_ids?.length ? t.client_ids : t.client_id ? [t.client_id] : []);
// A file attached to a task (kept in the private "task-files" storage bucket).
export type TaskFile = { path: string; name: string; size: number; type: string; by?: string; at?: string }; // by: who attached it
export const TASK_FILE_MAX_MB = 50; // Supabase Storage allows 50 MB a file on this project (Storage settings)
export const TASK_FILE_MAX = TASK_FILE_MAX_MB * 1024 * 1024;
export const TASK_FILES_MAX = 20;
export type TaskInput = Pick<AgencyTask, "title" | "client_id" | "assignee" | "department" | "due_date" | "notes"> & { assignees: string[]; client_ids: string[]; attachments: TaskFile[]; known?: string[] }; // known: the files the form started with
export type TaskHistory = { id: string; status: TaskStatus; note: string | null; changed_by: string | null; created_at: string };

// ---- Sales overview ----
export const LEAD_STAGE = { new: "New lead", call_done: "Call done", proposal_sent: "Proposal sent", won: "Won", lost: "Lost" } as const;
// Chance of winning at each open stage, used for "expected revenue".
export const STAGE_CHANCE: Record<"new" | "call_done" | "proposal_sent", number> = { new: 0.1, call_done: 0.25, proposal_sent: 0.5 };
export const LEAD_SOURCES = ["Website", "Referral", "LinkedIn", "Google Ads", "Meta Ads", "Cold outreach", "Event", "Other"] as const;
export type LeadStage = keyof typeof LEAD_STAGE;
export type Lead = {
  id: string; name: string; contact_name: string | null; contact_email: string | null; contact_phone: string | null;
  source: string | null; services: string[]; owner: string | null; stage: LeadStage; value: number | null;
  received_on: string; call_at: string | null; proposal_at: string | null; won_at: string | null; lost_at: string | null;
  stage_at: string; expected_close: string | null; lost_reason: string | null; notes: string | null;
  created_by: string | null; created_at: string; updated_at: string;
};
export type LeadInput = Pick<Lead, "name" | "contact_name" | "contact_email" | "contact_phone" | "source" | "services" | "owner" | "value" | "received_on" | "expected_close" | "notes">;
