import { redirect } from "next/navigation";
import { canOpen, homeFor } from "./access";
import { currentProfile } from "./users";

// Every restricted page runs this on each visit (also when moving inside the app, where the
// dashboard layout isn't re-run): someone whose department can't open it goes to their start page.
export function guarded<P>(path: string, Page: (props: P) => unknown) {
  return async function Guarded(props: P) {
    const me = await currentProfile();
    if (me && !canOpen(me, path)) redirect(homeFor(me));
    return Page(props) as React.ReactNode;
  };
}
