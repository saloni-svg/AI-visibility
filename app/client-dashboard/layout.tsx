import "../(dashboard)/agency/agency.css";
import "../(dashboard)/agency/leads/leads.css";
import "./client-dashboard.css";
import { redirect } from "next/navigation";
import { getLiClient } from "@/lib/lead-intel";
import { currentProfile } from "@/lib/users";
import ClientDashboardBar from "../components/ClientDashboardBar";

// The Client dashboard's frame: no RyzeIQ menu, just the client's name, Dashboard / Settings and Sign out.
export default async function ClientDashboardLayout({ children }: { children: React.ReactNode }) {
  const me = await currentProfile();
  if (!me) redirect("/login?next=/client-dashboard");
  if (me.role !== "client") redirect("/agency/leads"); // staff use Lead intelligence
  const client = me.li_client_id ? await getLiClient(me, me.li_client_id).catch(() => null) : null;
  const title = client?.name || "Client dashboard";
  return (
    <div className="cd-page">
      <ClientDashboardBar title={title} sub={client?.website || undefined} who={me.full_name?.trim() || me.email} />
      <main className="cd-main">{children}</main>
    </div>
  );
}
