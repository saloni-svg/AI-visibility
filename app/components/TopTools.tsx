"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import DomainForm from "./DomainForm";
import { currentMatch, GROUPS } from "./SidebarNav";
import { canOpen, type Who } from "@/lib/access";
import { useDomain } from "./useDomain";

// Top bar tools: domain box and "+ New analysis".
export default function TopTools({ who }: { who: Who }) {
  const path = usePathname();
  const analyses = canOpen(who, "/"); // the domain box and + New analysis are for those who can open AI / SEO
  const { urlDomain } = useDomain();
  // Keyword and prompt research don't use a domain, so the box is hidden there and the bar
  // shows where you are instead (no empty strip).
  const showDomain = analyses && !(path === "/" && !urlDomain) && !path.startsWith("/keywords") && !path.startsWith("/domain") && !path.startsWith("/agency") && !path.startsWith("/monthly-reports") && !path.startsWith("/prompts") && !path.startsWith("/tracking");
  const here = currentMatch(path) ?? GROUPS.flatMap((g) => g.items).filter((i) => i.match && i.match !== "/" && path.startsWith(i.match)).map((i) => i.match!).sort((a, b) => b.length - a.length)[0];
  const group = GROUPS.find((g) => g.items.some((i) => i.match && i.match !== "/" && i.match === here));
  const item = group?.items.find((i) => i.match === here);
  return (
    <>
      {showDomain ? (
        <DomainForm key={urlDomain ?? ""} initial={urlDomain ?? ""} />
      ) : (
        <p className="appbar-page">
          {group && item ? <><span>{group.title}</span><span aria-hidden="true">›</span><b>{item.label}</b></> : <b>Start a new analysis</b>}
        </p>
      )}
      {/* Not on the Agency pages (Agency dashboard, Task management, Sales overview, Monthly reports). */}
      {analyses && !(path.startsWith("/agency") || path.startsWith("/monthly-reports")) && <Link href="/" className={`appbar-new${path === "/" && !urlDomain ? " is-active" : ""}`}>+ New analysis</Link>}
    </>
  );
}
