"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Icon, { type IconName } from "./Icon";
import { currentMatch, GROUPS as ALL_GROUPS } from "./SidebarNav";
import { canOpen, homeFor, type Who } from "@/lib/access";
import { useDomain } from "./useDomain";

const GROUP_ICON: Record<string, IconName> = {
  Agency: "users", "AI Analysis": "sparkles", "SEO Research": "search",
  "Brand Performance": "chart", "AI Agents": "bot", "Boost & Monitor": "pulse",
};

// The RyzeIQ mark on the orange tile.
export function LogoTile() {
  return (
    <span className="sr-logo-tile" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 32 32" fill="none">
        <path d="M7 23.5 12.6 17.6l3.6 3.4 6.3-6.6" stroke="#15171C" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M23.6 5.6c.4 2.1 1.1 2.8 3.2 3.2-2.1.4-2.8 1.1-3.2 3.2-.4-2.1-1.1-2.8-3.2-3.2 2.1-.4 2.8-1.1 3.2-3.2Z" fill="#15171C" />
      </svg>
    </span>
  );
}

// Left navigation (Semrush-style): a narrow column of section icons with their names underneath,
// and beside it a panel that stays open with the chosen section's pages. « folds the panel away.
// Below 900px the icons become a top bar and the panel opens as a drop-down.
const SHORT: Record<string, string> = {
  Agency: "Agency", "AI Analysis": "AI", "SEO Research": "SEO", "Brand Performance": "Brand", "AI Agents": "Agents", "Boost & Monitor": "Monitor",
};

export default function IconRail({ profile, who, latestDomain }: { profile: React.ReactNode; who: Who; latestDomain: string | null }) {
  const path = usePathname();
  // Only the sections and pages this person's department can open (lib/access.ts).
  const GROUPS = ALL_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => canOpen(who, i.match ?? "/__section")) })).filter((g) => g.items.length);
  const { domain: opened } = useDomain();
  const domain = opened ?? latestDomain; // nothing opened in this browser yet: the agency's latest website
  const isCurrent = (match?: string, _always?: boolean) => !!match && match === currentMatch(path);
  const currentGroup = GROUPS.find((g) => g.items.some((i) => isCurrent(i.match, i.always)))?.title ?? GROUPS[0].title;
  const [open, setOpen] = useState<string>(currentGroup);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const box = useRef<HTMLElement>(null);
  const group = GROUPS.find((g) => g.title === open) ?? GROUPS[0];

  useEffect(() => { setOpen(currentGroup); setMobileOpen(false); }, [currentGroup, path]);
  useEffect(() => {
    try { setCollapsed(localStorage.getItem("navCollapsed") === "1"); } catch { /* storage unavailable */ }
  }, []);
  const toggleCollapsed = (v: boolean) => {
    setCollapsed(v);
    try { localStorage.setItem("navCollapsed", v ? "1" : "0"); } catch { /* storage unavailable */ }
  };
  // Phones: the drop-down closes on a click outside or Escape.
  useEffect(() => {
    if (!mobileOpen) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setMobileOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMobileOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [mobileOpen]);

  return (
    <nav className={`sr-nav${collapsed ? " is-collapsed" : ""}${mobileOpen ? " is-mobile-open" : ""}`} aria-label="Main" ref={box}>
      <div className="sr-rail">
        <Link href={homeFor(who)} className="sr-rail-logo" aria-label="RyzeIQ home"><LogoTile /></Link>
        <ul className="sr-rail-list">
          {GROUPS.map((g) => (
            <li key={g.title} className="sr-rail-item">
              <button type="button" className="sr-rail-btn" aria-label={g.title} aria-controls="sr-panel" aria-pressed={open === g.title && !collapsed}
                data-active={g.title === currentGroup ? "true" : undefined}
                onClick={() => { setOpen(g.title); if (collapsed) toggleCollapsed(false); setMobileOpen(open === g.title ? !mobileOpen : true); }}>
                <Icon name={GROUP_ICON[g.title] ?? "grid"} size={19} />
                <span className="sr-rail-label">{SHORT[g.title] ?? g.title}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="sr-rail-user">{profile}</div>
      </div>

      <div className="sr-panel" id="sr-panel" role="region" aria-label={group.title}>
        <p className="sr-panel-title">{group.title}</p>
        <ul>
          {group.items.map((item) => (
            <li key={item.label}>
              {item.href && (domain || item.always) ? (
                <Link href={item.href(domain ?? "")} aria-current={isCurrent(item.match, item.always) ? "page" : undefined}>{item.label}</Link>
              ) : (
                <span className="sr-panel-off" title={item.href ? "Analyze a domain first" : "Coming soon"}>
                  {item.label}{!item.href && <span className="sr-soon">Soon</span>}
                </span>
              )}
            </li>
          ))}
        </ul>
        <button type="button" className="sr-collapse" onClick={() => toggleCollapsed(true)} aria-label="Hide menu panel" title="Hide menu panel">«</button>
      </div>
    </nav>
  );
}
