"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import ClientLogo from "./ClientLogo";

type Item = { id: string; name: string; website: string | null };

// Lead intelligence: click the client's name to jump to another client, on the same tab.
export default function ClientSwitcher({ current, clients, tab, canAdd = false }: { current: Item; clients: Item[]; tab: "overview" | "sources" | "access"; canAdd?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  const suffix = tab === "overview" ? "" : `/${tab}`;
  const list = clients.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="li-switch" ref={box}>
      <button type="button" className="li-switch-btn" aria-expanded={open} aria-haspopup="listbox" onClick={() => setOpen((v) => !v)} disabled={clients.length < 2 && !canAdd}>
        <h1>{current.name}</h1>
        {(clients.length > 1 || canAdd) && <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>}
      </button>
      {open && (
        <div className="li-switch-menu" role="listbox" aria-label="Switch client">
          {clients.length > 8 && <input className="li-input" placeholder="Find a client…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />}
          <ul>
            {list.map((c) => (
              <li key={c.id}>
                <Link href={`/agency/leads/${c.id}${suffix}`} className={c.id === current.id ? "on" : ""} aria-current={c.id === current.id ? "page" : undefined} onClick={() => setOpen(false)}>
                  <ClientLogo name={c.name} website={c.website} size={26} />
                  <span>{c.name}</span>
                </Link>
              </li>
            ))}
            {!list.length && <li className="note">No client matches.</li>}
          </ul>
          {canAdd && (
            <div className="li-switch-foot">
              <Link href="/agency/leads?add=1" onClick={() => setOpen(false)}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                <span>Add client</span>
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
