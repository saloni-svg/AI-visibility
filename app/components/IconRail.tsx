"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Icon, { type IconName } from "./Icon";
import { GROUPS } from "./SidebarNav";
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

// 76px icon rail: one icon per section (name in a tooltip), its pages in a flyout panel,
// and the account at the bottom. Below 900px it becomes a horizontal top bar.
export default function IconRail({ profile }: { profile: React.ReactNode }) {
  const path = usePathname();
  const { domain } = useDomain();
  const [open, setOpen] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  const isCurrent = (match?: string, always?: boolean) => !!match && (path === match || (!!always && path.startsWith(match)));
  const currentGroup = GROUPS.find((g) => g.items.some((i) => isCurrent(i.match, i.always)))?.title ?? null;
  const group = GROUPS.find((g) => g.title === open);

  useEffect(() => setOpen(null), [path]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  return (
    <nav className="sr-rail" aria-label="Main" ref={box}>
      <Link href="/" className="sr-rail-logo" aria-label="RyzeIQ home"><LogoTile /></Link>
      <ul className="sr-rail-list">
        {GROUPS.map((g) => (
          <li key={g.title} className="sr-rail-item">
            <button type="button" className="sr-rail-btn" aria-label={g.title} aria-expanded={open === g.title} aria-controls="sr-flyout"
              data-active={g.title === currentGroup ? "true" : undefined} onClick={() => setOpen(open === g.title ? null : g.title)}>
              <Icon name={GROUP_ICON[g.title] ?? "grid"} size={20} />
            </button>
            <span className="sr-tip" role="tooltip">{g.title}</span>
          </li>
        ))}
      </ul>
      <div className="sr-rail-user">{profile}</div>

      {group && (
        <div className="sr-flyout" id="sr-flyout" role="region" aria-label={group.title}>
          <p className="sr-flyout-title">{group.title}</p>
          <ul>
            {group.items.map((item) => (
              <li key={item.label}>
                {item.href && (domain || item.always) ? (
                  <Link href={item.href(domain ?? "")} aria-current={isCurrent(item.match, item.always) ? "page" : undefined}>{item.label}</Link>
                ) : (
                  <span className="sr-flyout-off" title={item.href ? "Analyze a domain first" : "Coming soon"}>
                    {item.label}{!item.href && <span className="sr-soon">Soon</span>}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </nav>
  );
}
