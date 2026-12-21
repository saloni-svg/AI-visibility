import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { canUseMeetings, fathomAuthUrl, fathomRedirect, hasFathom } from "@/lib/fathom";
import { currentProfile } from "@/lib/users";

// Sends the person to Fathom to allow RyzeIQ to read their meetings (Agency › Meetings › Connect
// Fathom), with a random state value in a short-lived cookie, checked on the way back.
export async function GET(request: NextRequest) {
  if (!(await currentUser())) return NextResponse.redirect(new URL("/login", request.url));
  const me = await currentProfile();
  if (!me || !canUseMeetings(me)) return NextResponse.redirect(new URL("/agency/meeting-details", request.url));
  if (!hasFathom()) return NextResponse.redirect(new URL("/agency/meetings?fathom_error=Fathom+isn't+set+up+yet.+Add+FATHOM_CLIENT_ID+and+FATHOM_CLIENT_SECRET+to+the+environment.", request.url));
  const state = randomBytes(24).toString("base64url");
  const res = NextResponse.redirect(fathomAuthUrl(state, fathomRedirect(request.nextUrl.origin)));
  res.cookies.set("fathom_oauth", state, { httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:", path: "/fathom", maxAge: 600 });
  return res;
}
