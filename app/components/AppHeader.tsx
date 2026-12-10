import "./app-frame-v5.css";
import { Suspense } from "react";
import IconRail from "./IconRail";
import NavProgress from "./NavProgress";
import PageViewLogger from "./PageViewLogger";
import ProfileMenu from "./ProfileMenu";
import TopTools from "./TopTools";

// App frame ("Signal Room"): a 76px icon rail on the left, and a command bar on top with the
// RyzeIQ wordmark, the domain box (⌘K) and the page's own actions (filled in by CommandSlot).
export default function AppHeader({ email, name, role, department, latestDomain = null, children }: { email: string; name?: string | null; role?: string | null; department?: string | null; latestDomain?: string | null; children?: React.ReactNode }) {
  return (
    <div className="app-frame sr-frame">
      <Suspense fallback={<nav className="sr-nav" aria-label="Main" />}>
        <IconRail who={{ role, department }} latestDomain={latestDomain} profile={<ProfileMenu email={email} name={name} role={role} />} />
      </Suspense>
      <div className="app-body">
        <header className="appbar sr-command">
          <div className="appbar-row">
            <span className="sr-wordmark">RyzeIQ</span>
            <div className="appbar-tools">
              <Suspense fallback={null}><TopTools who={{ role, department }} /></Suspense>
              <div id="sr-command-actions" className="sr-command-actions" />
            </div>
          </div>
        </header>
        {children}
        <Suspense fallback={null}><PageViewLogger /></Suspense>
        <Suspense fallback={null}><NavProgress /></Suspense>
      </div>
    </div>
  );
}
