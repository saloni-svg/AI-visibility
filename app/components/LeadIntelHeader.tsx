import Link from "next/link";
import type { LiClient } from "@/lib/lead-intel-shared";

const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

// The top of a client's Lead intelligence pages: back link, name, and the Overview / Lead sources tabs.
export default function LeadIntelHeader({ client, tab, connected, access = true }: { client: LiClient; tab: "overview" | "sources" | "access"; connected?: number; access?: boolean }) {
  return (
    <>
      <header className="page-header li-head">
        <div>
          <p className="crumbs"><Link href="/agency/leads">← All clients</Link></p>
          <div className="li-title">
            <span className="li-avatar" aria-hidden="true">{initials(client.name)}</span>
            <div>
              <h1>{client.name}</h1>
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
