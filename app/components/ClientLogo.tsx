"use client";

import { useState } from "react";

const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
const host = (site: string | null | undefined) => {
  if (!site) return null;
  try { return new URL(/^https?:\/\//.test(site) ? site : `https://${site}`).hostname.replace(/^www\./, ""); } catch { return null; }
};

// A client's own logo (the icon from their website), or their initials when the site has none.
export default function ClientLogo({ name, website, size = 46, className = "" }: { name: string; website?: string | null; size?: number; className?: string }) {
  const domain = host(website);
  const [failed, setFailed] = useState(false);
  const show = domain && !failed;
  return (
    <span className={`li-avatar${show ? " has-logo" : ""} ${className}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.37) }} aria-hidden="true">
      {show ? (
        // Google's favicon service sends back a tiny generic globe when a site has no icon: show initials then.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`} alt="" width={size} height={size}
          onLoad={(e) => { if (e.currentTarget.naturalWidth < 32) setFailed(true); }} onError={() => setFailed(true)} />
      ) : initials(name)}
    </span>
  );
}
