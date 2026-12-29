import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasSameOrigin } from "@/lib/http";
import { cancelGoogleEvent, GoogleCalendarError, isCalendarWriter, listGoogleCalendars, updateGoogleEventIfAvailable } from "@/lib/integrations/google-calendar.mjs";
import { acquireGoogleCalendarBookingLock, getGoogleCalendarSession, handleGoogleCalendarError, releaseGoogleCalendarBookingLock } from "@/lib/integrations/google-calendar-server";
import { firstIssue } from "@/lib/validation";

const eventSchema = z.object({
  summary: z.string().trim().min(1).max(200),
  description: z.string().max(3000).default(""),
  start: z.string().datetime({ offset: true }),
  end: z.string().datetime({ offset: true }),
  timeZone: z.string().trim().min(1).max(80).default("Europe/Warsaw"),
});

type RouteContext = { params: Promise<{ eventId: string }> };

async function getWritableCalendar(session: NonNullable<Extract<Awaited<ReturnType<typeof getGoogleCalendarSession>>, { ok: true }>["session"]>) {
  if (!session.calendarId) throw new GoogleCalendarError("calendar_selection_required", "Najpierw wybierz kalendarz Google.", 409);
  const calendars = await listGoogleCalendars(session.accessToken);
  const selected = calendars.find(item => item.id === session.calendarId);
  if (!selected) throw new GoogleCalendarError("calendar_not_found", "Wybrany kalendarz nie jest już dostępny.", 404);
  if (!isCalendarWriter(selected.accessRole)) throw new GoogleCalendarError("google_forbidden", "Konto Google nie ma uprawnień do zapisu w tym kalendarzu.", 403);
  return session.calendarId;
}

async function readEventId(context: RouteContext) {
  const { eventId } = await context.params;
  return /^[A-Za-z0-9_-]{5,256}$/.test(eventId) ? eventId : null;
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const eventId = await readEventId(context);
  if (!eventId) return NextResponse.json({ error: "Nieprawidłowy identyfikator wydarzenia." }, { status: 400 });
  const parsed = eventSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error, "Sprawdź dane wydarzenia.") }, { status: 400 });
  const event = parsed.data;
  const duration = Date.parse(event.end) - Date.parse(event.start);
  if (duration <= 0 || duration > 31 * 24 * 60 * 60 * 1000) return NextResponse.json({ error: "Godzina zakończenia musi być późniejsza, a wydarzenie nie może przekraczać 31 dni." }, { status: 400 });
  const result = await getGoogleCalendarSession();
  if (!result.ok) return NextResponse.json({ code: result.code, error: result.message }, { status: result.status });
  let lockToken: string | null = null;
  try {
    const calendarId = await getWritableCalendar(result.session);
    lockToken = await acquireGoogleCalendarBookingLock(result.session, calendarId);
    if (!lockToken) return NextResponse.json({ code: "booking_in_progress", error: "Inna zmiana wydarzenia lub rezerwacja jest właśnie zapisywana. Spróbuj ponownie." }, { status: 409 });
    const saved = await updateGoogleEventIfAvailable(result.session.accessToken, calendarId, eventId, {
      summary: event.summary,
      description: event.description,
      start: { dateTime: event.start, timeZone: event.timeZone },
      end: { dateTime: event.end, timeZone: event.timeZone },
    });
    return NextResponse.json({ event: { id: saved.id, summary: saved.summary, status: saved.status }, confirmed: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (caught) {
    if (caught instanceof Error && caught.message === "booking_lock_unavailable") {
      return NextResponse.json({ code: "booking_lock_unavailable", error: "Nie udało się zablokować terminu. Spróbuj ponownie." }, { status: 503 });
    }
    const failure = await handleGoogleCalendarError(caught, result.session);
    return NextResponse.json({ code: failure.code, error: failure.message }, { status: failure.status });
  } finally {
    if (lockToken) await releaseGoogleCalendarBookingLock(result.session, result.session.calendarId || "", lockToken).catch(() => undefined);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const eventId = await readEventId(context);
  if (!eventId) return NextResponse.json({ error: "Nieprawidłowy identyfikator wydarzenia." }, { status: 400 });
  const result = await getGoogleCalendarSession();
  if (!result.ok) return NextResponse.json({ code: result.code, error: result.message }, { status: result.status });
  try {
    const calendarId = await getWritableCalendar(result.session);
    await cancelGoogleEvent(result.session.accessToken, calendarId, eventId);
    return NextResponse.json({ cancelled: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (caught) {
    const failure = await handleGoogleCalendarError(caught, result.session);
    return NextResponse.json({ code: failure.code, error: failure.message }, { status: failure.status });
  }
}
