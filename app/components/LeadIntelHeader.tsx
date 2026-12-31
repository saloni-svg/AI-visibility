import Link from "next/link";
import { canManageLi, liClientNames } from "@/lib/lead-intel";
import type { LiClient } from "@/lib/lead-intel-shared";
import { currentProfile } from "@/lib/users";
import ClientLogo from "./ClientLogo";
import ClientSwitcher from "./ClientSwitcher";

type Tab = "overview" | "sources" | "access";

// The top of a client's Lead intelligence pages: back link, logo, name (click it to switch client),
// and the Overview / Lead sources / Client access tabs.
export default async function LeadIntelHeader({ client, tab, connected, access = true }: { client: LiClient; tab: Tab; connected?: number; access?: boolean }) {
  const me = await currentProfile();
  const clients = me ? await liClientNames(me).catch(() => []) : [];
  return (
    <>
      <header className="page-header li-head">
        <div>
          <p className="crumbs"><Link href="/agency/leads">← All clients</Link></p>
          <div className="li-title">
            <ClientLogo name={client.name} website={client.website} />
            <div>
              <ClientSwitcher current={{ id: client.id, name: client.name, website: client.website }} clients={clients} tab={tab} canAdd={!!me && canManageLi(me)} />
              <p className="note">{[client.website, client.services.join(", ")].filter(Boolean).join(" · ") || "No services set"}</p>
            </div>
          </div>
        </div>
      </header>
      <nav className="li-tabs" aria-label="Client sections">
        <Link href={`/agency/leads/${client.id}`} className={tab === "overview" ? "is-active" : ""} aria-current={tab === "overview" ? "page" : undefined}>Overview</Link>
        <Link href={`/agency/leads/${client.id}/sources`} className={tab === "sources" ? "is-active" : ""} aria-current={tab === "sources" ? "page" : undefined}>
          Lead sources{connected != null && <span className="li-tab-count">{connected} connected</span>}
        </Link>
        {access && <Link href={`/agency/leads/${client.id}/access`} className={tab === "access" ? "is-active" : ""} aria-current={tab === "access" ? "page" : undefined}>Client access</Link>}
      </nav>
    </>
  );
}
