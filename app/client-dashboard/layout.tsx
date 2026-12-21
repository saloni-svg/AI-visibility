import "../(dashboard)/agency/agency.css";
import "../(dashboard)/agency/leads/leads.css";
import "./client-dashboard.css";
import { redirect } from "next/navigation";
import { db } from "@/lib/supabase";
import { currentProfile } from "@/lib/users";
import ClientDashboardBar from "../components/ClientDashboardBar";

const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";

// The Client dashboard's frame: no RyzeIQ menu, just the client's name, Dashboard / Settings and Sign out.
export default async function ClientDashboardLayout({ children }: { children: React.ReactNode }) {
  const me = await currentProfile();
  if (!me) redirect("/login?next=/client-dashboard");
  if (me.role !== "client") redirect("/agency/leads"); // staff use Lead intelligence
  const { data: client } = me.li_client_id
    ? await db().from("li_clients").select("name, website").eq("id", me.li_client_id).maybeSingle()
    : { data: null };
  const title = (client?.name as string | undefined) ?? "Lead dashboard";
  return (
    <div className="cd-page">
      <ClientDashboardBar title={title} sub={(client?.website as string | null) ?? undefined} initials={initials(title)} who={me.full_name?.trim() || me.email} />
      <main className="cd-main">{children}</main>
    </div>
  );
}
