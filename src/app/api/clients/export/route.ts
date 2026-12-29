import { NextResponse } from "next/server";
import { getVisitsActor } from "@/lib/booking/server";
import { formatPhone } from "@/lib/booking/phone.mjs";
import { dayKey } from "@/lib/booking/time.mjs";
import type { ClientOverview } from "@/lib/booking/types";
import { everyRow } from "@/lib/supabase/rows";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Cudzysłowy podwojone, a tekst udający formułę dostaje apostrof: arkusz nie może niczego uruchomić. */
const cell = (value: string | number | null) => { const text = String(value ?? ""); return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`; };

/** Lista klientów dla właściciela: plik, który otwiera się w polskim Excelu. */
export async function GET() {
  const actor = await getVisitsActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const rows = await everyRow<ClientOverview>((first, last) => actor.supabase.from("clients_overview").select("id,name,phone,email,visits_count,no_shows,last_at,next_at,revenue_gr").eq("organization_id", actor.organizationId).order("name").order("id").range(first, last));
  if (!rows) return NextResponse.json({ error: "Nie udało się przygotować listy. Spróbuj ponownie." }, { status: 503 });
  const lines = [["Imię i nazwisko", "Telefon", "E-mail", "Liczba wizyt", "Nieobecności", "Ostatnio", "Następny termin", "Razem zł"], ...rows.map(row => [row.name, row.phone ? formatPhone(row.phone) : "", row.email || "", row.visits_count, row.no_shows, row.last_at ? dayKey(row.last_at) : "", row.next_at ? dayKey(row.next_at) : "", (row.revenue_gr / 100).toFixed(2).replace(".", ",")])];
  return new NextResponse(`﻿${lines.map(line => line.map(cell).join(";")).join("\r\n")}\r\n`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="klienci-${dayKey(new Date())}.csv"`, "Cache-Control": "private, no-store" } });
}
