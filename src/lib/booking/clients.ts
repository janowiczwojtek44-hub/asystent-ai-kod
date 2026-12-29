import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { plain } from "@/lib/booking/slug.mjs";
import { normalizePhone } from "@/lib/booking/phone.mjs";
import type { ClientInput } from "@/lib/booking/input";
import type { ClientOverview } from "@/lib/booking/types";
import { everyRow } from "@/lib/supabase/rows";

type Known = { id: string; name: string; phone: string | null; email: string | null };

const OVERVIEW = "id,name,phone,email,source,reminders_off,marketing_consent_at,created_at,visits_count,no_shows,last_at,next_at,revenue_gr", PAGE = 60, DAY = 86400000;
export type ClientsView = "all" | "away" | "new";
export type ClientsPage = { clients: ClientOverview[]; total: number; more: boolean };
/** Znaki, które w filtrach PostgREST mają znaczenie, zamieniamy na spacje. */
const safeText = (value: string) => value.replace(/[%_,()"\\*]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
/** Dawno nie byli: ostatnia wizyta ponad 60 dni temu i żadnej umówionej. */
const awaySince = (now: number) => new Date(now - 60 * DAY).toISOString();

export async function searchClients(client: SupabaseClient, organizationId: string, { q = "", view = "all" as ClientsView, page = 0 } = {}): Promise<ClientsPage | null> {
  const text = safeText(q), now = Date.now();
  let query = client.from("clients_overview").select(OVERVIEW, { count: "exact" }).eq("organization_id", organizationId);
  if (text) {
    const digits = text.replace(/\D/g, ""), phone = normalizePhone(text);
    query = query.or([`name.ilike.%${text}%`, `email.ilike.%${text}%`, ...(digits.length >= 3 ? [`phone.ilike.%${phone ? phone.slice(1) : digits}%`] : [])].join(","));
  }
  if (view === "away") query = query.is("next_at", null).lt("last_at", awaySince(now)).order("last_at", { ascending: false });
  else if (view === "new") query = query.gte("created_at", new Date(now - 30 * DAY).toISOString()).order("created_at", { ascending: false });
  else query = query.order("name");
  const { data, error, count } = await query.order("id").range(page * PAGE, page * PAGE + PAGE - 1);
  return error ? null : { clients: (data || []) as ClientOverview[], total: count || 0, more: (count || 0) > (page + 1) * PAGE };
}

/** Liczby do nagłówka strony: ilu klientów i ilu z nich dawno nie było. */
export async function countClients(client: SupabaseClient, organizationId: string) {
  const base = () => client.from("clients_overview").select("id", { count: "exact", head: true }).eq("organization_id", organizationId);
  const [all, away] = await Promise.all([base(), base().is("next_at", null).lt("last_at", awaySince(Date.now()))]);
  return { all: all.count || 0, away: away.count || 0 };
}

/** Telefony i e-maile z całej kartoteki, żeby import nie dodał nikogo drugi raz. */
export async function knownContacts(client: SupabaseClient, organizationId: string) {
  const rows = await everyRow<{ phone: string | null; email: string | null }>((first, last) => client.from("clients").select("phone,email").eq("organization_id", organizationId).order("id").range(first, last));
  return rows && { phones: new Set(rows.flatMap(row => row.phone || [])), emails: new Set(rows.flatMap(row => row.email?.toLowerCase() || [])) };
}

/** Klient z tym samym telefonem albo e-mailem. */
export async function findKnownClient(client: SupabaseClient, organizationId: string, input: Pick<ClientInput, "phone" | "email">): Promise<Known | null> {
  for (const [column, value] of [["phone", input.phone], ["email", input.email]] as const) {
    if (!value) continue;
    const { data } = await client.from("clients").select("id,name,phone,email").eq("organization_id", organizationId).eq(column, value).order("created_at").limit(1);
    if (data?.length) return data[0] as Known;
  }
  return null;
}

/** Samo imię i nazwisko bez telefonu: używamy kartoteki tylko wtedy, gdy pasuje dokładnie jedna osoba. */
async function findByName(client: SupabaseClient, organizationId: string, name: string): Promise<Known | null> {
  const { data } = await client.from("clients").select("id,name,phone,email").eq("organization_id", organizationId).ilike("name", name.replace(/[\\%_]/g, "\\$&")).limit(2);
  return data?.length === 1 ? data[0] as Known : null;
}

export const clientRow = (input: ClientInput) => ({ name: input.name, phone: input.phone, email: input.email, address: input.address, notes: input.notes, details: input.details, reminders_off: input.remindersOff });

/**
 * Klient do wizyty: istniejący (ten sam telefon lub e-mail) albo nowy. Gdy numer jest już
 * w kartotece pod innym nazwiskiem, nazwisko zapisujemy tylko przy wizycie.
 */
export async function resolveClient(client: SupabaseClient, organizationId: string, userId: string, input: ClientInput, source: "manual" | "inbox"): Promise<{ id: string; contactName: string | null; known: Known | null } | null> {
  const known = input.phone || input.email ? await findKnownClient(client, organizationId, input) : await findByName(client, organizationId, input.name);
  if (known) return { id: known.id, contactName: plain(known.name) === plain(input.name) ? null : input.name, known };
  const { data, error } = await client.from("clients").insert({ ...clientRow(input), organization_id: organizationId, source, created_by: userId, marketing_consent_at: input.marketing ? new Date().toISOString() : null }).select("id").single();
  return error || !data ? null : { id: data.id, contactName: null, known: null };
}
