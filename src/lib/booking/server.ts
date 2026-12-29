import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { hasCustomerFeatureAccess } from "@/lib/admin/feature-access";
import { appUrl } from "@/lib/app-url.mjs";
import { clockText } from "@/lib/booking/arrival.mjs";
import { feedToken, visitToken } from "@/lib/booking/links.mjs";
import { inCardOrder } from "@/lib/booking/rooms.mjs";
import { defaultHours, type HoursRow } from "@/lib/booking/slots.mjs";
import { logoHref } from "@/lib/company/logo.mjs";
import { mustRead } from "@/lib/outage";
import { everyRow } from "@/lib/supabase/rows";
import { bankAccount, type DepositKind } from "@/lib/booking/deposit.mjs";
import type { BookingConfig, BookingResource, BookingService, BookingSettings, Business, MailChannel, Mailbox, OfferPhoto, Visit, VisitClient, VisitOpening } from "@/lib/booking/types";

export const SETTINGS_COLUMNS = "trade,mode,slug,online_enabled,intro,rules,slot_step_min,lead_time_min,horizon_days,buffer_min,break_start,break_end,closed_on_holidays,auto_confirm,choose_resource,cancel_window_h,checkin_time,checkout_time,min_nights,client_fields,mail_channel,confirm_email,remind_day,remind_day_hour,remind_soon,remind_soon_min,ask_review,recall,notify_owner,notify_email,brief,brief_hour,signature,feed_version,deposit_mode,deposit_percent,deposit_fixed_gr,deposit_kind,deposit_days,deposit_release,deposit_terms,pay_name,pay_account,pay_blik,ask_arrival,arrival_until,arrival_phone,ai_booking,share_stats,fill_gaps";
export const RESOURCE_COLUMNS = "id,kind,name,description,tone,capacity,price_gr,hours,online,is_active,position,deposit_gr,features,room_number,room_note,pick_room,twin_of";
export const SERVICE_COLUMNS = "id,name,description,prep_note,duration_min,price_gr,price_from,capacity,place,resource_ids,recall_days,fixed_times,online,tone,is_active,position,deposit_gr,features";
export const CLIENT_COLUMNS = "id,name,phone,email,address,notes,details,source,reminders_off,marketing_consent_at,created_at";
export const VISIT_COLUMNS = "id,kind,status,title,starts_at,ends_at,people,price_gr,address,note,client_note,source,series_id,attention,wants_earlier,confirmed_at,cancelled_by,remind_day_at,remind_soon_at,service_id,resource_id,contact_name,contact_phone,contact_email,deposit_gr,deposit_kind,deposit_asked_at,deposit_due_on,deposit_sent_at,deposit_paid_at,deposit_settled_at,deposit_kept,arrival_time,room_chosen,reminders_off,client:clients(id,name,phone,email,reminders_off)";

const MAILBOX_CHANNEL: Record<string, MailChannel> = { google_gmail: "gmail", imap_mail: "imap_email", microsoft_outlook: "other_email" };
/** Klucz serwera do podpisywania linków. Pusty = linków nie da się wystawić (nie ujawniamy dlaczego). */
export const linkKey = () => process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
export const visitUrl = (visitId: string) => { try { return `${appUrl()}/wizyta/${visitToken(visitId, linkKey())}`; } catch { return ""; } };
export const bookingUrl = (slug: string | null | undefined) => slug ? `${appUrl()}/r/${slug}` : "";

/** Zalogowana osoba w swojej firmie. manage: tylko właściciel lub administrator z kalendarzem w planie. */
export async function getVisitsActor({ manage = true } = {}) {
  const supabase = await createClient();
  if (!supabase) return { ok: false as const, status: 503, message: "Supabase nie jest skonfigurowany." };
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, status: 401, message: "Zaloguj się ponownie." };
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind === "ambiguous") return { ok: false as const, status: 409, message: "Wybierz aktywną firmę." };
  if (membership.kind !== "single") return { ok: false as const, status: 403, message: "Nie udało się ustalić firmy." };
  const { organization_id: organizationId, role } = membership.membership;
  if (manage && !["owner", "admin"].includes(role)) return { ok: false as const, status: 403, message: "Kalendarzem zarządza właściciel lub administrator firmy." };
  if (!await hasCustomerFeatureAccess(supabase, user.id, organizationId, "google_calendar")) return { ok: false as const, status: 403, message: "Kalendarz wizyt nie jest w Twoim planie." };
  return { ok: true as const, supabase, userId: user.id, email: user.email || "", organizationId, role };
}
export type VisitsActor = Extract<Awaited<ReturnType<typeof getVisitsActor>>, { ok: true }>;

export async function loadBookingConfig(client: SupabaseClient, organizationId: string): Promise<BookingConfig> {
  const [settings, services, resources, hours, profile, integrations, brand, photos] = await Promise.all([
    client.from("booking_settings").select(SETTINGS_COLUMNS).eq("organization_id", organizationId).maybeSingle<BookingSettings>(),
    client.from("booking_services").select(SERVICE_COLUMNS).eq("organization_id", organizationId).order("position").order("created_at").limit(200),
    client.from("booking_resources").select(RESOURCE_COLUMNS).eq("organization_id", organizationId).order("position").order("created_at").limit(100),
    client.from("business_hours").select("weekday,is_open,opens_at,closes_at").eq("organization_id", organizationId).order("weekday"),
    client.from("business_profiles").select("business_name,address,phone,business_email,industry,google_review_url,logo_path").eq("organization_id", organizationId).maybeSingle(),
    client.from("organization_integrations").select("provider,connection_status,provider_account_email").eq("organization_id", organizationId),
    client.from("quote_settings").select("logo_url,bank_account").eq("organization_id", organizationId).maybeSingle<{ logo_url: string | null; bank_account: string | null }>(),
    everyRow<OfferPhoto & { service_id: string | null; resource_id: string | null }>((first, last) => client.from("booking_photos").select("id,service_id,resource_id,room_id,width,height").eq("organization_id", organizationId).order("position").order("created_at").order("id").range(first, last)),
  ]);
  mustRead(settings, services, resources, hours, profile);
  const connected = (integrations.data || []).filter(item => item.connection_status === "connected");
  const current = settings.data || null, gallery = new Map<string, OfferPhoto[]>();
  for (const { service_id, resource_id, ...photo } of photos || []) { const owner = service_id || resource_id || ""; gallery.set(owner, [...(gallery.get(owner) || []), photo]); }
  const illustrated = <T extends { id: string }>(rows: unknown[] | null) => ((rows || []) as T[]).map(row => ({ ...row, photos: gallery.get(row.id) || [] }));
  let feedUrl = "";
  if (current) try { feedUrl = `${appUrl()}/api/public/kalendarz/${feedToken(organizationId, current.feed_version, linkKey())}`; } catch { /* brak klucza serwera */ }
  return {
    settings: current, services: illustrated<BookingService>(services.data), resources: inCardOrder(illustrated<BookingResource>(resources.data)),
    hours: defaultHours((hours.data || []) as HoursRow[]), business: { ...toBusiness(profile.data), logoUrl: logoHref(profile.data?.logo_path, brand.data?.logo_url) },
    mailboxes: connected.flatMap(item => MAILBOX_CHANNEL[item.provider] ? [{ channel: MAILBOX_CHANNEL[item.provider], account: item.provider_account_email || "" } satisfies Mailbox] : []),
    googleConnected: connected.some(item => item.provider === "google_calendar"), bookingUrl: bookingUrl(current?.slug), feedUrl, accountHint: bankAccount(brand.data?.bank_account),
  };
}

type ProfileRow = { business_name?: string | null; address?: string | null; phone?: string | null; business_email?: string | null; industry?: string | null; google_review_url?: string | null; logo_path?: string | null };
export const toBusiness = (row: ProfileRow | null | undefined): Business => ({ name: row?.business_name || "", address: row?.address || "", phone: row?.phone || "", email: row?.business_email || "", industry: row?.industry || "", reviewUrl: row?.google_review_url || "", logoUrl: logoHref(row?.logo_path) });

export type VisitRow = {
  id: string; kind: Visit["kind"]; status: Visit["status"]; title: string; starts_at: string; ends_at: string; people: number | null; price_gr: number | null; address: string; note: string; client_note: string;
  source: Visit["source"]; series_id: string | null; attention: Visit["attention"]; wants_earlier: boolean; confirmed_at: string | null; cancelled_by: Visit["cancelledBy"]; remind_day_at: string | null; remind_soon_at: string | null;
  service_id: string | null; resource_id: string | null; contact_name: string | null; contact_phone: string | null; contact_email: string | null;
  deposit_gr: number | null; deposit_kind: DepositKind | null; deposit_asked_at: string | null; deposit_due_on: string | null; deposit_sent_at: string | null; deposit_paid_at: string | null; deposit_settled_at: string | null; deposit_kept: boolean; arrival_time: string | null; room_chosen: boolean; reminders_off: boolean;
  client: { id: string; name: string; phone: string | null; email: string | null; reminders_off: boolean } | Array<{ id: string; name: string; phone: string | null; email: string | null; reminders_off: boolean }> | null;
};

export function toVisit(row: VisitRow): Visit {
  const person = Array.isArray(row.client) ? row.client[0] : row.client;
  const client: VisitClient | null = person ? { id: person.id, name: person.name, phone: person.phone, email: person.email, remindersOff: person.reminders_off } : null;
  return {
    id: row.id, kind: row.kind, status: row.status, title: row.title, startsAt: new Date(row.starts_at).toISOString(), endsAt: new Date(row.ends_at).toISOString(), people: row.people, priceGr: row.price_gr,
    address: row.address, note: row.note, clientNote: row.client_note, source: row.source, seriesId: row.series_id, attention: row.attention, wantsEarlier: row.wants_earlier,
    confirmedAt: row.confirmed_at, cancelledBy: row.cancelled_by, remindedAt: row.remind_day_at || row.remind_soon_at, serviceId: row.service_id, resourceId: row.resource_id,
    who: row.contact_name || client?.name || "", phone: row.contact_phone || client?.phone || null, email: row.contact_email || client?.email || null,
    client, url: row.kind === "block" ? "" : visitUrl(row.id),
    deposit: row.deposit_gr ? { gr: row.deposit_gr, kind: row.deposit_kind || "zaliczka", askedAt: row.deposit_asked_at, dueOn: row.deposit_due_on, sentAt: row.deposit_sent_at, paidAt: row.deposit_paid_at, settledAt: row.deposit_settled_at, kept: row.deposit_kept } : null,
    arrival: clockText(row.arrival_time), roomChosen: Boolean(row.room_chosen), remindersOff: Boolean(row.reminders_off),
  };
}

/** Wizyty zachodzące na przedział [from, to). */
export async function loadVisits(client: SupabaseClient, organizationId: string, { from, to }: { from: string; to: string }): Promise<Visit[]> {
  const rows = await everyRow<VisitRow>((first, last) => client.from("visits").select(VISIT_COLUMNS).eq("organization_id", organizationId).lt("starts_at", to).gt("ends_at", from).order("starts_at").order("id").range(first, last));
  if (!rows) throw new Error("visits_unavailable");
  return rows.map(toVisit);
}

/** Rezerwacje, na które właściciel ma spojrzeć: do potwierdzenia, nowe, przełożone, odwołane, czekające na zaliczkę i z zaliczką do rozliczenia. */
export async function loadVisitInbox(client: SupabaseClient, organizationId: string, now = new Date()): Promise<Visit[]> {
  const list = () => client.from("visits").select(VISIT_COLUMNS).eq("organization_id", organizationId).neq("kind", "block");
  const [current, refunds] = await Promise.all([
    list().or("attention.not.is.null,status.eq.pending").gt("ends_at", new Date(now.getTime() - 86400000).toISOString()).order("starts_at").limit(60),
    // Pieniądze do rozliczenia nie przeterminowują się razem z wizytą.
    list().eq("status", "cancelled").not("deposit_paid_at", "is", null).is("deposit_settled_at", null).order("starts_at").limit(30),
  ]);
  const rows = new Map([...(current.data || []), ...(refunds.data || [])].map(row => [(row as unknown as VisitRow).id, row as unknown as VisitRow]));
  const visits = [...rows.values()].map(toVisit).sort((left, right) => left.startsAt.localeCompare(right.startsAt)), freed = visits.filter(visit => visit.status === "cancelled" && visit.kind === "visit").map(visit => visit.id);
  if (!freed.length) return visits;
  // Od najstarszego, więc przy powtórnie odwołanej wizycie zostaje najnowszy wpis.
  const { data } = await client.from("visit_openings").select("visit_id,status,offered,taken:visits!visit_openings_organization_id_taken_visit_id_fkey(contact_name,clients(name))").eq("organization_id", organizationId).in("visit_id", freed).order("created_at");
  const openings = new Map(((data || []) as unknown as OpeningRow[]).map(row => [row.visit_id, { status: row.status, offered: row.offered, takenBy: row.taken?.contact_name || row.taken?.clients?.name || null }]));
  return visits.map(visit => ({ ...visit, opening: openings.get(visit.id) || null }));
}
type OpeningRow = { visit_id: string; status: VisitOpening["status"]; offered: number; taken: { contact_name: string | null; clients: { name: string } | null } | null };

/** Kto chce przyjść wcześniej: pewne, przyszłe wizyty z zaznaczoną prośbą, od najbliższej. */
export async function loadEarlyQueue(client: SupabaseClient, organizationId: string, now = new Date()): Promise<Visit[]> {
  const { data } = await client.from("visits").select(VISIT_COLUMNS).eq("organization_id", organizationId).eq("kind", "visit").eq("wants_earlier", true).in("status", ["booked", "confirmed"]).gt("starts_at", now.toISOString()).order("starts_at").limit(30);
  return ((data || []) as unknown as VisitRow[]).map(toVisit);
}
