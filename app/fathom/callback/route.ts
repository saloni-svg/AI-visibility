import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { logAction } from "@/lib/activity";
import { fathomRedirect, saveFathomConnection } from "@/lib/fathom";

// Fathom sends the person back here after they allow access (see /fathom/connect).
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const back = new URL("/agency/meetings", request.url);
  const done = (key: string, value: string) => {
    back.searchParams.set(key, value);
    const res = NextResponse.redirect(back);
    res.cookies.set("fathom_oauth", "", { path: "/fathom", maxAge: 0 });
    return res;
  };
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));
  if (p.get("error")) return done("fathom_error", p.get("error") === "access_denied" ? "Fathom connection was cancelled." : `Fathom sign-in failed: ${p.get("error")}`);
  const state = request.cookies.get("fathom_oauth")?.value;
  if (!state || p.get("state") !== state || !p.get("code")) return done("fathom_error", "Fathom sign-in expired. Try Connect Fathom again.");
  try {
    await saveFathomConnection(user.id, p.get("code")!, fathomRedirect(request.nextUrl.origin));
    await logAction({ id: user.id, email: user.email ?? "" }, "connectFathom", null).catch(() => null);
    return done("fathom", "connected");
  } catch (err) {
    return done("fathom_error", (err as Error).message);
  }
}
