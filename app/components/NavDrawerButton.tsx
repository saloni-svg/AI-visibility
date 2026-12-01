"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

// Phones (≤640px): the left menu folds into a drawer under the logo; this button opens it.
// Hidden on wider screens (app/brand.css). Closes itself after following a link.
export default function NavDrawerButton() {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    document.documentElement.dataset.nav = open ? "open" : "closed";
  }, [open]);
  return (
    <button type="button" className="rz-drawer-btn" aria-expanded={open} aria-controls="rz-leftnav" aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen(!open)}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        {open ? <path d="M18 6 6 18M6 6l12 12" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
      </svg>
    </button>
  );
}
