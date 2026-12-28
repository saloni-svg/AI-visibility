import "./wa.css";
import { guarded } from "@/lib/access-guard";
import { COUNTRIES, COUNTRY_CODES } from "@/lib/countries";
import { recentAnalyses, SETUP } from "@/lib/site-analysis";
import WebsiteAnalysisTest from "../../components/WebsiteAnalysisTest";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function WebsiteAnalysisPage() {
  const { rows, setup } = await recentAnalyses();
  const countries = COUNTRY_CODES.map((c) => ({ code: c, name: COUNTRIES[c].name }));
  return (
    <main className="dash wa-page">
      <header className="page-header">
        <div>
          <p className="crumbs">Home <span aria-hidden="true">›</span> SEO research <span aria-hidden="true">›</span> Free website analysis</p>
          <h1>Free website analysis <span className="wa-badge">Test</span></h1>
          <p className="subtitle">Try the report that visitors of digitalryze.com will get. Enter any website and an email: the report is built in 1–3 minutes and emailed with a link to its page. The form on the website isn't connected yet.</p>
        </div>
      </header>
      {setup ? <p className="wa-setup">{SETUP}</p> : <WebsiteAnalysisTest rows={rows} countries={countries} />}
    </main>
  );
}

export default guarded("/website-analysis", WebsiteAnalysisPage);
