import { NextResponse } from "next/server";
import { sendDueEmails } from "@/lib/site-analysis";

// Called every minute by a timer in Supabase (migration 0045): sends the free website analysis
// emails that are due (10 minutes after the request). Safe to call any time: it only sends what's
// due and not sent yet.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try { return NextResponse.json({ ok: true, ...(await sendDueEmails()) }); }
  catch (e) { return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 }); }
}
