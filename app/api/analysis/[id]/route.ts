import { NextResponse } from "next/server";
import { authorised, getAnalysis } from "@/lib/site-analysis";

// One report: { id, domain, name, email, status (running | ready | failed), step, data, error }.
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!authorised(req)) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  const row = await getAnalysis((await params).id);
  if (!row) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const { id, domain, name, email, status, step, data, error, created_at } = row;
  return NextResponse.json({ id, domain, name, email, status, step, data, error, created_at });
}
