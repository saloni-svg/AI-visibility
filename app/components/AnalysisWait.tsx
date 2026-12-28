"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Shown while the report is being built (checks again every 5 seconds), or when it failed.
export default function AnalysisWait({ domain, step, failed }: { domain: string; step: string | null; failed: string | null }) {
  const router = useRouter();
  useEffect(() => {
    if (failed) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [failed, router]);
  return (
    <main className="an-wrap an-wait">
      {failed ? (
        <>
          <h1>We couldn't finish the analysis of {domain}</h1>
          <p>{failed}</p>
        </>
      ) : (
        <>
          <span className="an-spin" aria-hidden="true" />
          <h1>Analysing {domain}…</h1>
          <p role="status">{step ?? "Working"}. This takes 1–3 minutes; the page updates by itself.</p>
        </>
      )}
    </main>
  );
}
