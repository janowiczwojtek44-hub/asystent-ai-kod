import { NextResponse } from "next/server";
import { getVisitsActor } from "@/lib/booking/server";
import { calendarFacts } from "@/lib/booking/reply";
import { factsText } from "@/lib/booking/inquiry.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ caseId: string }> };

/** Gotowe zdanie z wolnymi terminami do odpowiedzi na wiadomość. Bez AI. */
export async function GET(_request: Request, { params }: Params) {
  const { caseId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(caseId)) return NextResponse.json({ error: "Nie znaleziono wiadomości." }, { status: 404 });
  const actor = await getVisitsActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const { data: item } = await actor.supabase.from("inbox_cases").select("channel,subject,message_body,received_at").eq("organization_id", actor.organizationId).eq("id", caseId).maybeSingle<{ channel: string; subject: string | null; message_body: string | null; received_at: string | null }>();
  if (!item) return NextResponse.json({ error: "Nie znaleziono wiadomości." }, { status: 404 });
  try {
    const facts = await calendarFacts(actor.supabase, actor.organizationId, actor.userId, `${item.subject || ""}\n${item.message_body || ""}`, { channel: item.channel, written: item.received_at });
    if (!facts) return NextResponse.json({ error: "Najpierw ustaw kalendarz." }, { status: 409 });
    return NextResponse.json({ text: factsText(facts) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch { return NextResponse.json({ error: "Nie udało się sprawdzić wolnych terminów. Spróbuj ponownie." }, { status: 503 }); }
}
