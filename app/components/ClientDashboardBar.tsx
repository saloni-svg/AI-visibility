"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "../(auth)/actions";

// The top of the Client dashboard: the client's name, Dashboard / Settings, who's signed in and Sign out.
export default function ClientDashboardBar({ title, sub, initials, who }: { title: string; sub?: string; initials: string; who: string }) {
  const path = usePathname();
  const tabs = [{ href: "/client-dashboard", label: "Dashboard" }, { href: "/client-dashboard/settings", label: "Settings" }];
  return (
    <header className="cd-bar">
      <div className="cd-brand">
        <span className="li-avatar" aria-hidden="true">{initials}</span>
        <div><b>{title}</b><span>{sub ? `${sub} · ` : ""}Client dashboard</span></div>
      </div>
      <nav className="cd-tabs" aria-label="Client dashboard">
        {tabs.map((t) => <Link key={t.href} href={t.href} className={path === t.href ? "on" : ""} aria-current={path === t.href ? "page" : undefined}>{t.label}</Link>)}
      </nav>
      <div className="cd-user">
        <span className="cd-who">{who}</span>
        <form action={signOut}><button type="submit" className="btn-secondary btn-small">Sign out</button></form>
      </div>
    </header>
  );
}
