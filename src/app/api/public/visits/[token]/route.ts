import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { arrivalChoices, canChangeArrival } from "@/lib/booking/arrival.mjs";
import { findFreeDays, movingOptions } from "@/lib/booking/availability";
import { waitsForDeposit } from "@/lib/booking/deposit.mjs";
import { queueClientEmail, queueOwnerEmail } from "@/lib/booking/notify";
import { declineOffer, takeOffer } from "@/lib/booking/openings-server";
import { calendarOperator, canChangeAlone, findPublicVisit, isOpenVisit, type PublicVisit } from "@/lib/booking/public";
import { visitAction } from "@/lib/booking/public-input";
import { dayKey, isDay } from "@/lib/booking/time.mjs";
import { SHORT_BREAK } from "@/lib/outage";
import { firstIssue } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ token: string }> };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status, headers: { "Cache-Control": "no-store" } });
const MISSING = "Link jest nieaktualny. Skontaktuj się z firmą bezpośrednio.";

/** Wolne godziny na zmianę terminu. */
async function movable(service: SupabaseClient, found: PublicVisit, from: string, days: number) {
  const { config, visit, organizationId } = found, options = movingOptions(config, visit);
  if (!options) return null;
  return findFreeDays(service, organizationId, { config, ...options, people: visit.people || 1, ignoreVisitId: visit.id, from, days, forClient: true, operatorId: await calendarOperator(service, organizationId, config) });
}

export async function GET(request: NextRequest, { params }: Params) {
  const service = createServiceClient();
  if (!service) return fail(SHORT_BREAK, 503);
  const found = await findPublicVisit(service, (await params).token).catch(() => "down" as const);
  if (found === "down") return fail(SHORT_BREAK, 503);
  if (!found || !found.enabled || !isOpenVisit(found.visit)) return fail(MISSING, 404);
  const from = request.nextUrl.searchParams.get("from"), days = Math.min(31, Math.max(1, Number(request.nextUrl.searchParams.get("days")) || 28));
  if (!isDay(from)) return fail("Wybierz dzień.", 400);
  try {
    const free = await movable(service, found, from, days);
    if (!free) return fail("Tej rezerwacji nie da się przełożyć online. Zadzwoń do firmy.", 409);
    return NextResponse.json({ days: free.days.map(({ day, slots }) => ({ day, slots: slots.filter(slot => slot.start !== found.visit.startsAt).map(({ start, label, left }) => ({ start, label, left })) })) }, { headers: { "Cache-Control": "no-store" } });
  } catch { return fail("Nie udało się pobrać wolnych terminów. Spróbuj ponownie za chwilę.", 503); }
}

/** To, co klient może zrobić sam: potwierdzić, podać godzinę przyjazdu, zgłosić przelew, przełożyć, odwołać, poprosić o wcześniejszy termin, wyłączyć przypomnienia. */
export async function POST(request: NextRequest, { params }: Params) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const parsed = visitAction.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstIssue(parsed.error), 400);
  const service = createServiceClient();
  if (!service) return fail(SHORT_BREAK, 503);
  const found = await findPublicVisit(service, (await params).token).catch(() => "down" as const);
  if (found === "down") return fail(SHORT_BREAK, 503);
  if (!found) return fail(MISSING, 404);
  const { visit, config } = found, input = parsed.data, now = new Date(), iso = now.toISOString();

  // Rezygnacja z wiadomości działa zawsze, także po wizycie i po wygaśnięciu planu firmy.
  if (input.action === "reminders") {
    // Czy zmienić całą kartotekę, czy tylko tę rezerwację, decyduje baza. Kto zarezerwował na cudzy telefon, nie wyłączy tej osobie przypomnień.
    const { data, error } = await service.rpc("set_visit_messages", { target_visit_id: visit.id, turn_on: input.on, from_message: found.fromMessage });
    return error || !data ? fail("Nie udało się zapisać. Spróbuj ponownie.", 503) : NextResponse.json({ ok: true });
  }
  if (!found.enabled) return fail("Zmiany online są teraz niedostępne. Skontaktuj się z firmą bezpośrednio.", 409);
  // Godzinę przyjazdu gość poprawia do końca dnia przyjazdu, także gdy doba już się zaczęła.
  if (input.action === "arrival") {
    if (!canChangeArrival(visit, config.settings, now)) return fail("Godziny przyjazdu nie można już zmienić tutaj. Zadzwoń do nas.", 409);
    if (input.time === visit.arrival) return NextResponse.json({ ok: true });
    if (!arrivalChoices(visit, config.settings!, now).includes(input.time)) return fail("Tej godziny nie ma na liście. Wybierz inną albo zadzwoń do nas.", 409);
    // Rezerwacja, której właściciel jeszcze nie widział, zostaje na liście jako nowa.
    const { data } = await service.from("visits").update({ arrival_time: input.time, attention: visit.attention === "new" ? "new" : "arrival" }).eq("id", visit.id).eq("kind", "stay").in("status", ["pending", "booked", "confirmed"]).select("id");
    if (!data?.length) return fail("Nie udało się zapisać. Odśwież stronę.", 409);
    const [client] = await Promise.all([
      config.settings!.confirm_email ? queueClientEmail(service, visit.id, "arrival", now, { limited: true }).catch(() => "failed" as const) : "no_email" as const,
      queueOwnerEmail(service, visit.id, "arrival", { previousArrival: visit.arrival || "", client: { phone: visit.phone, email: visit.email } }).catch(() => null),
    ]);
    return NextResponse.json({ ok: true, mail: client === "queued" });
  }
  if (!isOpenVisit(visit, now)) return fail("Tego terminu nie można już zmienić.", 409);
  const update = (values: Record<string, unknown>, from: string[]) => service.from("visits").update(values).eq("id", visit.id).in("status", from).gt("starts_at", iso).select("id");

  if (input.action === "confirm") {
    if (visit.status === "confirmed") return NextResponse.json({ ok: true });
    if (visit.status === "pending") return fail(waitsForDeposit(visit) ? "Ta rezerwacja czeka jeszcze na wpłatę." : "Ten termin czeka jeszcze na potwierdzenie firmy.", 409);
    const { data } = await update({ status: "confirmed", confirmed_at: iso }, ["booked"]);
    return data?.length ? NextResponse.json({ ok: true }) : fail("Nie udało się zapisać. Odśwież stronę.", 409);
  }
  if (input.action === "deposit") {
    if (!waitsForDeposit(visit)) return fail("Ta rezerwacja nie czeka już na wpłatę. Odśwież stronę.", 409);
    const fresh = input.on && !visit.deposit?.sentAt;
    // Zgłoszony przelew wstrzymuje zwolnienie terminu; pieniądze zaznacza dopiero firma.
    const { data } = await service.from("visits").update({ deposit_sent_at: input.on ? visit.deposit?.sentAt || iso : null, ...(fresh ? { attention: "new" } : {}) }).eq("id", visit.id).eq("status", "pending").is("deposit_paid_at", null).gt("starts_at", iso).select("id");
    if (!data?.length) return fail("Nie udało się zapisać. Odśwież stronę.", 409);
    if (fresh) await queueOwnerEmail(service, visit.id, "deposit_sent", { client: { phone: visit.phone, email: visit.email } }).catch(() => null);
    return NextResponse.json({ ok: true });
  }
  if (input.action === "earlier") {
    const { data } = await update({ wants_earlier: input.on }, ["pending", "booked", "confirmed"]);
    return data?.length ? NextResponse.json({ ok: true }) : fail("Nie udało się zapisać. Odśwież stronę.", 409);
  }
  // Wolny termin z e-maila. Firma sama go zaproponowała, więc nie liczy się tu godzina, do której klient może zmieniać plany.
  if (input.action === "decline") return await declineOffer(service, visit.id, input.opening) ? NextResponse.json({ ok: true }) : fail("Nie udało się zapisać. Odśwież stronę.", 409);
  if (input.action === "take") {
    const result = await takeOffer(service, input.opening, visit.id, day => movable(service, found, day, 1)).catch(() => null);
    if (!result) return fail("Nie udało się zapisać terminu. Spróbuj ponownie za chwilę.", 503);
    if (!result.ok) return fail(result.gone ? "Ktoś był szybszy i tej godziny już nie ma. Twój termin zostaje bez zmian." : "Tego terminu nie można już zmienić.", 409, { gone: result.gone });
    if (!result.repeated) await queueOwnerEmail(service, visit.id, "filled", { previousStartsAt: visit.startsAt, recoveredGr: result.recoveredGr, client: { phone: visit.phone, email: visit.email } }).catch(() => null);
    return NextResponse.json({ ok: true, status: "booked" });
  }
  if (!canChangeAlone(visit, config, now)) return fail("Na zmianę przez internet jest już za późno. Zadzwoń do firmy.", 409);

  if (input.action === "cancel") {
    const note = [visit.clientNote, input.reason && `Powód odwołania: ${input.reason}`].filter(Boolean).join("\n").slice(0, 1000);
    const { data } = await update({ status: "cancelled", cancelled_by: "client", cancelled_at: iso, attention: "cancelled", client_note: note }, ["pending", "booked", "confirmed"]);
    if (!data?.length) return fail("Nie udało się odwołać. Odśwież stronę.", 409);
    await queueOwnerEmail(service, visit.id, "cancelled", { client: { phone: visit.phone, email: visit.email, note: input.reason } }).catch(() => null);
    return NextResponse.json({ ok: true });
  }

  if (visit.kind === "stay") return fail("Terminu pobytu nie da się zmienić online. Zadzwoń do firmy.", 409);
  let free: Awaited<ReturnType<typeof movable>>;
  const start = new Date(input.start).toISOString();
  try { free = await movable(service, found, dayKey(start), 1); } catch { return fail("Nie udało się sprawdzić terminu. Spróbuj ponownie za chwilę.", 503); }
  const slot = free?.days[0]?.slots.find(item => item.start === start);
  if (!free || !slot) return fail("Ten termin jest już zajęty. Wybierz inny.", 409, { taken: true });
  const { data, error } = await service.rpc("move_visit_online", { target_visit_id: visit.id, new_starts_at: slot.start, new_ends_at: slot.end, candidates: free.finder.poolAt(slot.start) });
  const moved = data as { ok: boolean; code?: string; status?: string; previous_starts_at?: string } | null;
  if (error || !moved) return fail("Nie udało się zmienić terminu. Spróbuj ponownie za chwilę.", 503);
  if (!moved.ok) return moved.code === "slot_taken" ? fail("Ten termin jest już zajęty. Wybierz inny.", 409, { taken: true }) : fail("Tego terminu nie można już zmienić.", 409);
  await Promise.all([
    queueOwnerEmail(service, visit.id, "moved", { previousStartsAt: moved.previous_starts_at || visit.startsAt, client: { phone: visit.phone, email: visit.email } }).catch(() => null),
    // Zmiana terminu zmienia datę w tytule przelewu, a czasem też termin wpłaty.
    waitsForDeposit(visit) ? queueClientEmail(service, visit.id, "deposit").catch(() => null) : null,
  ]);
  return NextResponse.json({ ok: true, status: moved.status });
}
