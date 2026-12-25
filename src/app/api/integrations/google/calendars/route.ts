import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasSameOrigin } from "@/lib/http";
import { isCalendarWriter, listGoogleCalendars } from "@/lib/integrations/google-calendar.mjs";
import { getGoogleCalendarSession, handleGoogleCalendarError } from "@/lib/integrations/google-calendar-server";

const selectionSchema = z.object({ calendarId: z.string().trim().min(1).max(512) });

export async function GET() {
  const result = await getGoogleCalendarSession();
  if (!result.ok) return NextResponse.json({ code: result.code, error: result.message }, { status: result.status });
  try {
    const calendars = await listGoogleCalendars(result.session.accessToken);
    return NextResponse.json({ calendars, selectedCalendarId: result.session.calendarId }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (caught) {
    const failure = await handleGoogleCalendarError(caught, result.session);
    return NextResponse.json({ code: failure.code, error: failure.message }, { status: failure.status });
  }
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsed = selectionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Wybierz poprawny kalendarz Google." }, { status: 400 });
  const result = await getGoogleCalendarSession();
  if (!result.ok) return NextResponse.json({ code: result.code, error: result.message }, { status: result.status });
  try {
    const calendars = await listGoogleCalendars(result.session.accessToken);
    const calendar = calendars.find(item => item.id === parsed.data.calendarId);
    if (!calendar) return NextResponse.json({ error: "Nie znaleziono kalendarza na połączonym koncie." }, { status: 404 });
    if (!isCalendarWriter(calendar.accessRole)) return NextResponse.json({ error: "Wybierz kalendarz, do którego konto Google ma uprawnienia do zapisu." }, { status: 403 });
    const { data, error } = await result.session.supabase.from("organization_integrations")
      .update({ selected_calendar_id: calendar.id })
      .eq("organization_id", result.session.organizationId)
      .eq("provider", "google_calendar")
      .select("selected_calendar_id")
      .maybeSingle();
    if (error || !data) return NextResponse.json({ error: "Nie udało się zapisać wyboru kalendarza. Sprawdź migrację 0004 i politykę RLS." }, { status: 500 });
    return NextResponse.json({ selectedCalendarId: data.selected_calendar_id });
  } catch (caught) {
    const failure = await handleGoogleCalendarError(caught, result.session);
    return NextResponse.json({ code: failure.code, error: failure.message }, { status: failure.status });
  }
}
