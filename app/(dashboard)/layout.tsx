import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { canOpen, homeFor } from "@/lib/access";
import { currentUser } from "@/lib/auth";
import { currentProfile } from "@/lib/users";
import AppHeader from "../components/AppHeader";
import AgencyAssistant from "../components/AgencyAssistant";

// Hosted (e.g. Vercel): let page requests and server actions run up to 5 minutes. Agent steps,
// Keyword Planner lookups and AI checks can take a few minutes.
export const maxDuration = 300;

// Every dashboard page: navigation on the left, domain box and account on top.
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const profile = await currentProfile(); // null until the 0015 migration has run
  // Departments see only their part of RyzeIQ (lib/access.ts); anything else goes to their start page.
  const path = (await headers()).get("x-ryzeiq-path");
  if (profile && path && !canOpen(profile, path)) redirect(homeFor(profile));
  return (
    <div className="app-top">
      <AppHeader email={user.email ?? "your account"} name={profile?.full_name} role={profile?.role} department={profile?.department ?? null}>{children}</AppHeader>
      {profile && <AgencyAssistant />}
    </div>
  );
}
