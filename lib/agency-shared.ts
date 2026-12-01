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
export type TeamMember = { id: string; name: string; email: string; role: string };

