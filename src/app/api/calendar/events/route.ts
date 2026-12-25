import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import { hasSameOrigin } from "@/lib/http";
import { createGoogleEventIfAvailable, getGoogleFreeBusy, GoogleCalendarError, isCalendarWriter, listGoogleCalendars, listGoogleEvents } from "@/lib/integrations/google-calendar.mjs";
import { acquireGoogleCalendarBookingLock, getGoogleCalendarSession, handleGoogleCalendarError, releaseGoogleCalendarBookingLock } from "@/lib/integrations/google-calendar-server";
import { firstIssue } from "@/lib/validation";

const periodSchema = z.object({ start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }) });
const eventSchema = z.object({
  summary: z.string().trim().min(1, "Podaj tytuł wydarzenia.").max(200),
  description: z.string().max(3000).default(""),
  start: z.string().datetime({ offset: true }),
  end: z.string().datetime({ offset: true }),
  timeZone: z.string().trim().min(1).max(80).default("Europe/Warsaw"),
});

function validPeriod(start: string, end: string) {
  const duration = Date.parse(end) - Date.parse(start);
  return Number.isFinite(duration) && duration > 0 && duration <= 31 * 24 * 60 * 60 * 1000;
}

async function verifyWriter(session: NonNullable<Extract<Awaited<ReturnType<typeof getGoogleCalendarSession>>, { ok: true }>["session"]>) {
  if (!session.calendarId) throw new GoogleCalendarError("calendar_selection_required", "Najpierw wybierz kalendarz Google.", 409);
  const calendars = await listGoogleCalendars(session.accessToken);
  const selected = calendars.find(calendar => calendar.id === session.calendarId);
  if (!selected) throw new GoogleCalendarError("calendar_not_found", "Wybrany kalendarz nie jest już dostępny.", 404);
  if (!isCalendarWriter(selected.accessRole)) throw new GoogleCalendarError("google_forbidden", "Konto Google nie ma uprawnień do zapisu w wybranym kalendarzu.", 403);
  return session.calendarId;
}

export async function GET(request: NextRequest) {
  const range = periodSchema.safeParse({ start: request.nextUrl.searchParams.get("start"), end: request.nextUrl.searchParams.get("end") });
  if (!range.success || !validPeriod(range.data.start, range.data.end)) return NextResponse.json({ error: "Podaj zakres czasu nie dłuższy niż 31 dni." }, { status: 400 });
  const result = await getGoogleCalendarSession();
  if (!result.ok) return NextResponse.json({ code: result.code, error: result.message }, { status: result.status });
  if (!result.session.calendarId) return NextResponse.json({ code: "calendar_selection_required", error: "Wybierz kalendarz Google, z którego aplikacja ma korzystać." }, { status: 409 });
  try {
    const [events, busy] = await Promise.all([
      listGoogleEvents(result.session.accessToken, result.session.calendarId, { timeMin: range.data.start, timeMax: range.data.end }),
      getGoogleFreeBusy(result.session.accessToken, result.session.calendarId, { timeMin: range.data.start, timeMax: range.data.end }),
    ]);
    return NextResponse.json({ events, busy, calendarId: result.session.calendarId }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (caught) {
    const failure = await handleGoogleCalendarError(caught, result.session);
    return NextResponse.json({ code: failure.code, error: failure.message }, { status: failure.status });
  }
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const idempotencyKey = request.headers.get("idempotency-key") || "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
    return NextResponse.json({ error: "Brakuje prawidłowego klucza idempotencji." }, { status: 400 });
  }
  const parsed = eventSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error, "Sprawdź dane wydarzenia.") }, { status: 400 });
  const event = parsed.data;
  if (!validPeriod(event.start, event.end)) return NextResponse.json({ error: "Godzina zakończenia musi być późniejsza, a wydarzenie nie może przekraczać 31 dni." }, { status: 400 });
  const result = await getGoogleCalendarSession();
  if (!result.ok) return NextResponse.json({ code: result.code, error: result.message }, { status: result.status });
  let lockToken: string | null = null;
  try {
    const calendarId = await verifyWriter(result.session);
    lockToken = await acquireGoogleCalendarBookingLock(result.session, calendarId);
    if (!lockToken) return NextResponse.json({ code: "booking_in_progress", error: "Inna rezerwacja jest właśnie zapisywana. Odśwież dostępność i spróbuj ponownie." }, { status: 409 });
    const requestHash = createHash("sha256").update(JSON.stringify({
      summary: event.summary,
      description: event.description,
      start: event.start,
      end: event.end,
      timeZone: event.timeZone,
    })).digest("hex");
    const saved = await createGoogleEventIfAvailable(result.session.accessToken, calendarId, {
      summary: event.summary,
      description: event.description,
      start: { dateTime: event.start, timeZone: event.timeZone },
      end: { dateTime: event.end, timeZone: event.timeZone },
    }, { idempotencyKey, requestHash });
    return NextResponse.json({ event: { id: saved.id, summary: saved.summary, status: saved.status }, confirmed: true }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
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
