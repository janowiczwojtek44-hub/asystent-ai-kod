import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getGoogleFreeBusy } from "@/lib/integrations/google-calendar.mjs";
import { getGoogleCalendarSession, handleGoogleCalendarError } from "@/lib/integrations/google-calendar-server";

const rangeSchema = z.object({ start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }) });

export async function GET(request: NextRequest) {
  const range = rangeSchema.safeParse({ start: request.nextUrl.searchParams.get("start"), end: request.nextUrl.searchParams.get("end") });
  const duration = range.success ? Date.parse(range.data.end) - Date.parse(range.data.start) : 0;
  if (!range.success || duration <= 0 || duration > 31 * 24 * 60 * 60 * 1000) return NextResponse.json({ error: "Podaj poprawny zakres czasu nie dłuższy niż 31 dni." }, { status: 400 });
  const result = await getGoogleCalendarSession();
  if (!result.ok) return NextResponse.json({ code: result.code, error: result.message }, { status: result.status });
  if (!result.session.calendarId) return NextResponse.json({ code: "calendar_selection_required", error: "Wybierz kalendarz Google." }, { status: 409 });
  try {
    const busy = await getGoogleFreeBusy(result.session.accessToken, result.session.calendarId, { timeMin: range.data.start, timeMax: range.data.end });
    return NextResponse.json({ busy, calendarId: result.session.calendarId }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (caught) {
    const failure = await handleGoogleCalendarError(caught, result.session);
    return NextResponse.json({ code: failure.code, error: failure.message }, { status: failure.status });
  }
}
