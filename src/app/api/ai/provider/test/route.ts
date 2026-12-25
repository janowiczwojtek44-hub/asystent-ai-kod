import { NextRequest, NextResponse } from "next/server";
import { hasSameOrigin } from "@/lib/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  return NextResponse.json({ error: "Użyj katalogu modeli w ustawieniach dostawców AI." }, { status: 410 });
}
