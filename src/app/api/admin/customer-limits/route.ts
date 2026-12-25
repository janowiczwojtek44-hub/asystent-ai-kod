import { NextRequest, NextResponse } from "next/server";
import { hasSameOrigin } from "@/lib/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PUT(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  return NextResponse.json({ error: "Administratorzy nie mogą ustalać limitów wykorzystania własnych kluczy klientów." }, { status: 410 });
}
