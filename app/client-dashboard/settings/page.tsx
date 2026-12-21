import { getLiClient } from "@/lib/lead-intel";
import { db } from "@/lib/supabase";
import { currentProfile } from "@/lib/users";
import ClientSettings from "../../components/ClientSettings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings · RyzeIQ" };

// Client dashboard › Settings: the client's own profile and password.
export default async function ClientSettingsPage() {
  const me = (await currentProfile())!;
  const [client, { data: auth }] = await Promise.all([
    me.li_client_id ? getLiClient(me, me.li_client_id).catch(() => null) : Promise.resolve(null),
    db().auth.admin.getUserById(me.id),
  ]);
  return (
    <ClientSettings
      profile={{ full_name: me.full_name, email: me.email, phone: me.phone, job_title: me.job_title, created_at: me.created_at, last_sign_in_at: auth?.user?.last_sign_in_at ?? null }}
      business={client ? { name: client.name, website: client.website || null } : null}
    />
  );
}
