import "../keywords/keywords.css";
import "./domain.css";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { COUNTRIES, COUNTRY_CODES, isCountry, type CountryCode } from "@/lib/countries";
import { cleanDomain } from "@/lib/domain";
import { domainExtras, getDomainReport, isStale, recentDomains } from "@/lib/domain-overview";
import DomainOverview from "../../components/DomainOverview";
import { guarded } from "@/lib/access-guard";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function DomainPage({ searchParams }: { searchParams: Promise<{ domain?: string; country?: string }> }) {
  if (!(await currentUser())) redirect("/login");
  const p = await searchParams;
  const domain = cleanDomain(p.domain ?? "") ?? "";
  const country: CountryCode = isCountry(p.country) ? p.country : "US";
  const [{ report, saved }, recent, extras] = await Promise.all([
    domain ? getDomainReport(domain, country) : Promise.resolve({ report: null, saved: true }),
    recentDomains().catch(() => []),
    domain ? domainExtras(domain).catch(() => ({ ai: null, gsc: null })) : Promise.resolve({ ai: null, gsc: null }),
  ]);
  const countries = COUNTRY_CODES.map((c) => ({ code: c, name: COUNTRIES[c].name, flag: COUNTRIES[c].flag }));

  return (
    <main className="dash do-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> SEO research <span aria-hidden="true">›</span> Domain overview</p>
          <h1>Domain Overview{domain && <>: <span className="muted-strong">{domain}</span></>}</h1>
          <p className="subtitle">Traffic, keywords, competitors, ads and backlinks for any website, plus your AI visibility and real Search Console clicks for your own sites.</p>
        </div>
      </header>
      <DomainOverview key={`${domain}|${country}`} domain={domain} country={country} countries={countries}
        initial={report} saved={saved} stale={report ? isStale(report) : false} extras={extras} recent={recent.filter((r) => r.domain !== domain || r.country !== country).slice(0, 7)} />
    </main>
  );
}

export default guarded("/domain", DomainPage);
