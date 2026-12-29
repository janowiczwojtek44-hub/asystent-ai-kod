import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasSameOrigin } from "@/lib/http";
import { getVisitsActor, loadBookingConfig } from "@/lib/booking/server";
import { clientFieldsInput, hoursInput, resourceInput, serviceInput, settingsInput } from "@/lib/booking/input";
import { MAX_PHOTOS, photoPaths } from "@/lib/booking/photos.mjs";
import { roomTag } from "@/lib/booking/rooms.mjs";
import { slugify } from "@/lib/booking/slug.mjs";
import { minutesInput, parseTime, WEEKDAY_NAMES } from "@/lib/booking/time.mjs";
import { LOGO_BUCKET } from "@/lib/company/logo.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { horizonFor, TRADES, tradeByKey } from "@/lib/trades/presets.mjs";
import { firstIssue } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const id = z.string().uuid();

const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("setup"), trade: z.enum(TRADES.map(trade => trade.key) as [string, ...string[]]), services: z.array(serviceInput).max(60), resources: z.array(resourceInput).max(40),
    fields: clientFieldsInput, online: z.boolean(),
  }),
  z.object({ action: z.literal("settings"), settings: settingsInput }),
  // newId: numer nowej pozycji nadaje przeglądarka, żeby od razu dodać do niej zdjęcia, a ponowiony zapis nie zrobił drugiej.
  z.object({ action: z.literal("service"), id: id.nullish(), newId: id.optional(), item: serviceInput }),
  z.object({ action: z.literal("resource"), id: id.nullish(), newId: id.optional(), item: resourceInput }),
  // Prawdziwe numery takich samych pokoi z jednej karty. Bez id: nowy pokój. Pusta lista: rozdziel je na osobne pozycje.
  z.object({ action: z.literal("units"), id, units: z.array(z.object({ id: id.optional(), number: z.string().trim().min(1, "Wpisz numer każdego pokoju.").max(12, "Numer pokoju może mieć najwyżej 12 znaków."), note: z.string().trim().max(120, "Opis jednego pokoju może mieć najwyżej 120 znaków.").optional(), photos: z.array(id).max(MAX_PHOTOS).optional() })).max(40, "Na jednej karcie może być najwyżej 40 pokoi.") }),
  z.object({ action: z.literal("photos"), kind: z.enum(["service", "resource"]), id, order: z.array(id).max(20), remove: z.array(id).max(20) }),
  z.object({ action: z.literal("remove"), kind: z.enum(["service", "resource"]), id }),
  z.object({ action: z.literal("order"), kind: z.enum(["service", "resource"]), ids: z.array(id).min(1).max(200) }),
  z.object({ action: z.literal("hours"), hours: hoursInput }),
  z.object({ action: z.literal("new-feed") }),
]);

export async function GET() {
  const actor = await getVisitsActor({ manage: false });
  if (!actor.ok) return fail(actor.message, actor.status);
  return NextResponse.json({ config: await loadBookingConfig(actor.supabase, actor.organizationId) }, { headers: { "Cache-Control": "private, no-store" } });
}

type Actor = Extract<Awaited<ReturnType<typeof getVisitsActor>>, { ok: true }>;
const photosOf = ({ supabase, organizationId }: Actor, kind: "service" | "resource", item: string) => supabase.from("booking_photos").select("id,position").eq("organization_id", organizationId).eq(kind === "service" ? "service_id" : "resource_id", item);
/** Pliki zdjęć, których nie ma już w ofercie. Gdy się nie uda, i tak nikt ich nie zobaczy. */
async function dropPhotoFiles({ supabase, organizationId }: Actor, ids: string[]) {
  if (!ids.length) return;
  const { error } = await supabase.storage.from(LOGO_BUCKET).remove(photoPaths(organizationId, ids));
  if (error) console.error("Offer photo files removal failed", { count: ids.length, error: error.name });
}

/** Odpowiedzi bazy na zapis numerów pokoi. */
function unitsProblem(answer: { code?: string; number?: string; stays?: number } | null) {
  const stays = answer?.stays || 0, number = roomTag(answer?.number || "");
  return {
    invalid: "Sprawdź numery pokoi. Każdy może mieć od 1 do 12 znaków, a opis obok do 120.", repeated: "Dwa pokoje mają ten sam numer. Popraw jeden z nich.", changed: "Pokoje zmieniły się w międzyczasie. Odśwież stronę i spróbuj ponownie.",
    missing: "Tego pokoju już nie ma. Odśwież stronę.", too_many: "Osiągnięto limit 100 pokoi.",
    busy: `Pokój ${number} ma jeszcze ${stays} ${pluralPl(stays, ["rezerwację", "rezerwacje", "rezerwacji"])}. Przenieś je do innego pokoju w kalendarzu, a potem usuń ten numer.`,
  }[answer?.code || ""] || "Nie udało się zapisać numerów pokoi. Spróbuj ponownie.";
}

/** Reguły bazy, które właściciel może poprawić sam. */
const RULE_ERRORS: Array<[string, string]> = [
  ["booking_settings_deposit_check", "Żeby włączyć zaliczki, wpisz numer konta albo telefon do BLIK-a. Przy stałej kwocie podaj też kwotę."],
  ["booking_settings_pay_account_check", "Sprawdź numer konta. Powinien mieć 26 cyfr."],
];
const SAVE_ERRORS: Record<string, string> = { "23505": "Ten adres jest już zajęty. Wybierz inny.", "23514": "Sprawdź ustawienia: przerwa musi mieć początek i koniec, a rezerwacje online wymagają adresu strony." };

/** Pierwsze ustawienie. Adres strony rezerwacji jest unikalny w całej aplikacji, więc zajęty dostaje końcówkę. */
async function createSettings({ supabase, organizationId, userId }: Actor, row: Record<string, unknown>, slug: string) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const { error } = await supabase.from("booking_settings").upsert({ ...row, slug: attempt ? `${slug.slice(0, 40)}-${attempt < 4 ? attempt + 1 : Math.floor(1000 + Math.random() * 9000)}` : slug, organization_id: organizationId, updated_by: userId }, { onConflict: "organization_id" });
    if (!error) return null;
    if (error.code !== "23505") break;
  }
  return "Nie udało się zapisać ustawień. Spróbuj ponownie.";
}
async function updateSettings({ supabase, organizationId, userId }: Actor, change: Record<string, unknown>) {
  const { data, error } = await supabase.from("booking_settings").update({ ...change, updated_by: userId }).eq("organization_id", organizationId).select("organization_id");
  return error ? RULE_ERRORS.find(([rule]) => error.message.includes(rule))?.[1] || SAVE_ERRORS[error.code] || "Nie udało się zapisać ustawień. Spróbuj ponownie." : data?.length ? null : "Najpierw ustaw kalendarz.";
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const actor = await getVisitsActor();
  if (!actor.ok) return fail(actor.message, actor.status);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { supabase, organizationId } = actor, input = parsed.data;
  const done = async (status = 200, notice?: string) => NextResponse.json({ config: await loadBookingConfig(supabase, organizationId), notice }, { status });

  if (input.action === "setup") {
    const trade = tradeByKey(input.trade), config = await loadBookingConfig(supabase, organizationId);
    const problem = await createSettings(actor, {
      trade: trade.key, mode: trade.mode, slot_step_min: trade.step, buffer_min: trade.buffer, lead_time_min: trade.lead, client_fields: input.fields, online_enabled: input.online,
      horizon_days: horizonFor(trade), notify_email: config.settings?.notify_email || config.business.email || actor.email,
    }, config.settings?.slug || slugify(config.business.name) || "rezerwacje");
    if (problem) return fail(problem, 503);
    // Kreator można powtórzyć: nie dublujemy usług i osób o tej samej nazwie.
    const known = new Set(config.services.map(item => item.name.toLowerCase())), staff = new Set(config.resources.map(item => item.name.toLowerCase()));
    const services = input.services.filter(item => !known.has(item.name.toLowerCase())), resources = input.resources.filter(item => !staff.has(item.name.toLowerCase()));
    const results = await Promise.all([
      services.length ? supabase.from("booking_services").insert(services.map((item, index) => ({ ...item, resource_ids: [], tone: index % 8, organization_id: organizationId, position: config.services.length + index }))) : null,
      resources.length ? supabase.from("booking_resources").insert(resources.map((item, index) => ({ ...item, tone: index % 8, organization_id: organizationId, position: config.resources.length + index }))) : null,
    ]);
    if (results.some(result => result?.error)) return fail("Ustawienia zapisane, ale części usług nie udało się dodać. Dodaj je w kalendarzu, w zakładce z usługami.", 503);
    return done(201);
  }
  if (input.action === "hours") {
    const rows = input.hours.map(item => ({ organization_id: organizationId, weekday: item.weekday, is_open: item.is_open, opens_at: minutesInput(parseTime(item.opens_at)!), closes_at: minutesInput(parseTime(item.closes_at)!) }));
    const { error } = await supabase.from("business_hours").upsert(rows, { onConflict: "organization_id,weekday" });
    if (error) return fail("Nie udało się zapisać godzin. Spróbuj ponownie.", 503);
    // Ten sam tekst czyta asystent, gdy klient pyta o godziny otwarcia.
    await supabase.from("business_profiles").update({ opening_hours: rows.filter(item => item.is_open).sort((left, right) => left.weekday - right.weekday).map(item => `${WEEKDAY_NAMES[item.weekday - 1].replace(/^./, letter => letter.toUpperCase())} ${item.opens_at}–${item.closes_at}`).join("; ") }).eq("organization_id", organizationId);
    return done();
  }
  if (input.action === "settings") {
    const change = input.settings;
    if (change.online_enabled) {
      const config = await loadBookingConfig(supabase, organizationId), stays = (change.mode || config.settings?.mode) === "stays";
      if (stays ? !config.resources.some(item => item.kind === "room" && item.is_active && item.online) : !config.services.some(item => item.is_active && item.online)) return fail(stays ? "Najpierw dodaj pokój lub domek dostępny online." : "Najpierw dodaj usługę dostępną online.", 409);
    }
    const problem = await updateSettings(actor, change);
    return problem ? fail(problem, 409) : done();
  }
  if (input.action === "service" || input.action === "resource") {
    const table = input.action === "service" ? "booking_services" : "booking_resources";
    const { data: last, count } = await supabase.from(table).select("position", { count: "exact" }).eq("organization_id", organizationId).order("position", { ascending: false }).limit(1);
    if (!input.id && (count || 0) >= (input.action === "service" ? 200 : 100)) return fail("Osiągnięto limit pozycji.", 409);
    const update = (target: string) => supabase.from(table).update(input.item).eq("organization_id", organizationId).eq("id", target).select("id");
    let { data, error } = input.id ? await update(input.id) : await supabase.from(table).insert({ ...(input.newId ? { id: input.newId } : {}), ...input.item, organization_id: organizationId, position: last?.length ? last[0].position + 1 : 0 }).select("id");
    // Pierwsza próba się zapisała, tylko odpowiedź nie dotarła.
    if (error?.code === "23505" && input.newId) ({ data, error } = await update(input.newId));
    if (error || !data?.length) return fail(input.id && !error ? "Tej pozycji już nie ma. Odśwież stronę." : "Nie udało się zapisać. Spróbuj ponownie.", error ? 503 : 404);
    return done(input.id ? 200 : 201);
  }
  if (input.action === "remove") {
    let hidden: string[] = [];
    if (input.kind === "resource") {
      // Pusta lista osób znaczy „każdy”. Usługę, którą robiła tylko ta osoba, chowamy więc w rezerwacjach online.
      const { data: linked } = await supabase.from("booking_services").select("id,name,resource_ids").eq("organization_id", organizationId).contains("resource_ids", [input.id]);
      const next = (linked || []).map(item => ({ id: item.id, name: item.name as string, resource_ids: (item.resource_ids as string[]).filter(value => value !== input.id) }));
      await Promise.all(next.map(item => supabase.from("booking_services").update({ resource_ids: item.resource_ids, ...(item.resource_ids.length ? {} : { online: false }) }).eq("organization_id", organizationId).eq("id", item.id)));
      hidden = next.filter(item => !item.resource_ids.length).map(item => item.name);
    }
    const { data: photos } = await photosOf(actor, input.kind, input.id);
    const { error } = await supabase.from(input.kind === "service" ? "booking_services" : "booking_resources").delete().eq("organization_id", organizationId).or(input.kind === "resource" ? `id.eq.${input.id},twin_of.eq.${input.id}` : `id.eq.${input.id}`);
    if (!error) await dropPhotoFiles(actor, (photos || []).map(photo => photo.id as string));
    return error ? fail("Nie udało się usunąć. Spróbuj ponownie.", 503) : done(200, hidden.length ? `Bez wykonawcy: ${hidden.join(", ")}. Ukryliśmy to w rezerwacjach online, przypisz inną osobę.` : undefined);
  }
  if (input.action === "units") {
    const { data, error } = await supabase.rpc("save_room_units", { target_organization_id: organizationId, target_room_id: input.id, units: input.units });
    const answer = data as { ok: boolean; code?: string; number?: string; stays?: number } | null;
    return error ? fail(unitsProblem(null), 503) : answer?.ok ? done() : fail(unitsProblem(answer), 409);
  }
  if (input.action === "photos") {
    const { data: rows, error } = await photosOf(actor, input.kind, input.id), photos = (rows || []) as Array<{ id: string; position: number }>, gone = photos.filter(photo => input.remove.includes(photo.id)).map(photo => photo.id);
    const removal = gone.length ? await supabase.from("booking_photos").delete().eq("organization_id", organizationId).in("id", gone) : null;
    if (error || removal?.error) return fail("Nie udało się zapisać zdjęć. Spróbuj ponownie.", 503);
    await dropPhotoFiles(actor, gone);
    // Zdjęcia dodane w tym czasie w drugiej karcie zostają na końcu.
    const left = photos.filter(photo => !gone.includes(photo.id)).sort((one, other) => one.position - other.position), place = (photo: { id: string }) => { const at = input.order.indexOf(photo.id); return at < 0 ? input.order.length : at; };
    const results = await Promise.all([...left].sort((one, other) => place(one) - place(other)).map((photo, position) => photo.position === position ? null : supabase.from("booking_photos").update({ position }).eq("organization_id", organizationId).eq("id", photo.id)));
    return results.some(result => result?.error) ? fail("Zdjęcia są zapisane, ale nie udało się zmienić kolejności.", 503) : done();
  }
  if (input.action === "order") {
    // Rozdajemy te same numery w nowej kolejności, więc zamiana dwóch pozycji to dwa zapisy.
    const table = input.kind === "service" ? "booking_services" : "booking_resources";
    const { data: rows } = await supabase.from(table).select("id,position").eq("organization_id", organizationId);
    const known = new Map((rows || []).map(item => [item.id as string, item.position as number])), ids = input.ids.filter(item => known.has(item)), slots = ids.map(item => known.get(item)!).sort((left, right) => left - right);
    const changed = ids.map((item, index) => ({ item, position: slots[index] })).filter(({ item, position }) => known.get(item) !== position).slice(0, 30);
    const results = await Promise.all(changed.map(({ item, position }) => supabase.from(table).update({ position }).eq("organization_id", organizationId).eq("id", item)));
    return results.some(result => result.error) ? fail("Nie udało się zapisać kolejności.", 503) : done();
  }
  const { data: current } = await supabase.from("booking_settings").select("feed_version").eq("organization_id", organizationId).maybeSingle();
  const problem = await updateSettings(actor, { feed_version: ((current?.feed_version || 1) % 30000) + 1 });
  return problem ? fail(problem, 503) : done();
}
