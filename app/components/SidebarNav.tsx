"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

export type Item = { label: string; href?: (domain: string) => string; match?: string; always?: boolean };
export const GROUPS: { title: string; items: Item[] }[] = [
  { title: "Agency", items: [{ label: "Agency dashboard", href: () => "/agency", match: "/agency", always: true }, { label: "Client overview", href: () => "/agency/clients", match: "/agency/clients", always: true }, { label: "Task management", href: () => "/agency/tasks", match: "/agency/tasks", always: true }, { label: "Sales overview", href: () => "/agency/sales", match: "/agency/sales", always: true }, { label: "Monthly reports", href: () => "/monthly-reports", match: "/monthly-reports", always: true }, { label: "Lead intelligence", href: () => "/agency/leads", match: "/agency/leads", always: true }, { label: "Meetings", href: () => "/agency/meetings", match: "/agency/meetings", always: true }, { label: "Meeting details", href: () => "/agency/meeting-details", match: "/agency/meeting-details", always: true }] },
  {
    title: "AI Analysis",
    items: [
      { label: "Visibility overview", href: (d) => `/?domain=${d}`, match: "/" },
      { label: "Competitor research", href: (d) => `/competitors?domain=${d}`, match: "/competitors" },
      { label: "Change explainer", href: (d) => `/changes?domain=${d}`, match: "/changes" },
      { label: "Prompt research", href: (d) => (d ? `/prompts?domain=${d}` : "/prompts"), match: "/prompts", always: true },
    ],
  },
  {
    title: "SEO Research",
    items: [
      { label: "Domain overview", href: (d) => (d ? `/domain?domain=${d}` : "/domain"), match: "/domain", always: true },
      { label: "Keyword overview", href: (d) => (d ? `/keywords?domain=${d}` : "/keywords"), match: "/keywords", always: true },
      { label: "Free website analysis", href: () => "/website-analysis", match: "/website-analysis", always: true },
    ],
  },
  { title: "Brand Performance", items: [{ label: "Brand performance" }, { label: "Perception" }, { label: "Narrative drivers" }, { label: "Questions" }] },
  {
    // AI agents that analyse a domain and do the work; more agents get added here.
    title: "AI Agents",
    items: [
      { label: "SEO agent", href: (d) => `/seo?domain=${d}`, match: "/seo" },
      { label: "Content agent", href: (d) => `/agent?domain=${d}`, match: "/agent" },
      { label: "AI voice agent", href: () => "/voice-agent", match: "/voice-agent", always: true },
    ],
  },
  {
    title: "Boost & Monitor",
    items: [
      { label: "Page fixes", href: (d) => `/fixes?domain=${d}`, match: "/fixes" },
      { label: "Position tracking", href: (d) => `/positions?domain=${d}`, match: "/positions" },
      { label: "Site audit", href: () => "/audit", match: "/audit", always: true },
      { label: "Review management", href: (d) => `/reviews?domain=${d}`, match: "/reviews" },
      { label: "Prompt tracking", href: () => "/tracking", match: "/tracking", always: true },
    ],
  },
];

// The nav item for this page: the longest match, so /agency/tasks is Task management, not Agency dashboard.
export function currentMatch(path: string): string | null {
  let best: string | null = null;
  for (const g of GROUPS) for (const i of g.items) {
    if (i.match && (path === i.match || (i.always && path.startsWith(i.match))) && (!best || i.match.length > best.length)) best = i.match;
  }
  return best;
}

// Section links for the chosen domain. Items without a page yet show "Soon".
export default function SidebarNav() {
  const path = usePathname();
  const domain = useSearchParams().get("domain");

  return (
    <nav aria-label="Main" className="side-nav">
      {/* Not on the Agency pages (Agency dashboard, Task management, Sales overview, Monthly reports). */}
      {!(path.startsWith("/agency") || path.startsWith("/monthly-reports")) && <Link href="/" className={`side-new${path === "/" && !domain ? " is-active" : ""}`}>+ New analysis</Link>}
      {GROUPS.map((g) => (
        <div key={g.title} className="side-group">
          <p className="side-heading">{g.title}</p>
          <ul>
            {g.items.map((item) => (
              <li key={item.label}>
                {item.href && (domain || item.always) ? (
                  <Link href={item.href(domain ?? "")} aria-current={item.match && item.match === currentMatch(path) ? "page" : undefined}>{item.label}</Link>
                ) : (
                  <span className="side-disabled" title={item.href ? "Analyze a domain first" : "Coming soon"}>
                    {item.label}
                    {!item.href && <span className="soon">Soon</span>}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
