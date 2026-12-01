"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cleanDomain } from "@/lib/domain";

// Domain box: checks the input, then opens the analysis page for it.
export default function DomainForm({ initial = "", large = false, button = "Analyze" }: { initial?: string; large?: boolean; button?: string }) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  // ⌘K / Ctrl+K jumps to the domain box (top bar only).
  useEffect(() => {
    if (large) return;
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input.current?.focus(); input.current?.select(); }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [large]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const domain = cleanDomain(value);
    if (!domain) return setError("Enter a domain, like example.com");
    setError("");
    router.push(`/analyze?domain=${encodeURIComponent(domain)}`);
  }

  return (
    <form onSubmit={submit} className={`domain-form${large ? " domain-form-large" : ""}`} noValidate>
      <label htmlFor={large ? "domain-hero" : "domain-bar"} className="sr-only">Website domain</label>
      <span className="sr-field-icon" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      </span>
      <input
        ref={input}
        id={large ? "domain-hero" : "domain-bar"}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Enter a domain, like example.com"
        aria-invalid={!!error}
        aria-describedby={error ? "domain-error" : undefined}
        autoComplete="off"
      />
      {!large && <kbd className="sr-kbd" aria-hidden="true">⌘K</kbd>}
      <button type="submit" className="btn-primary">{button}</button>
      {error && <p id="domain-error" className="field-error">{error}</p>}
    </form>
  );
}
