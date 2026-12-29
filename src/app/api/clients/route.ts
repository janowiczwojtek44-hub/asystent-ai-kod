import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasSameOrigin } from "@/lib/http";
import { getVisitsActor } from "@/lib/booking/server";
import { clientRow, findKnownClient, knownContacts, searchClients } from "@/lib/booking/clients";
import { clientInput } from "@/lib/booking/input";
import { normalizePhone } from "@/lib/booking/phone.mjs";
import { firstIssue } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const fail = (error: string, status = 400, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status });
const importRow = z.object({ name: z.string().trim().min(1).max(120), phone: z.string().max(40).default(""), email: z.string().max(320).default(""), notes: z.string().max(2000).default("") });
const postSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("search"), q: z.string().max(200).default(""), view: z.enum(["all", "away", "new"]).default("all"), page: z.number().int().min(0).max(200).default(0) }),
  z.object({ action: z.literal("create"), client: clientInput, allowDuplicate: z.boolean().default(false) }),
  z.object({ action: z.literal("import"), rows: z.array(importRow).min(1, "Brak klientów do zapisania.").max(2000) }),
]);

/** Wyszukiwanie idzie metodą POST, żeby nazwiska i telefony nie trafiały do adresów i logów. */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const parsed = postSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const actor = await getVisitsActor({ manage: parsed.data.action !== "search" });
  if (!actor.ok) return fail(actor.message, actor.status);
  if (parsed.data.action === "search") {
    const page = await searchClients(actor.supabase, actor.organizationId, parsed.data);
    return page ? NextResponse.json(page, { headers: { "Cache-Control": "private, no-store" } }) : fail("Nie udało się wczytać klientów. Odśwież stronę.", 503);
  }
  const { supabase, organizationId, userId } = actor;
  if (parsed.data.action === "create") {
    const input = parsed.data.client, known = parsed.data.allowDuplicate ? null : await findKnownClient(supabase, organizationId, input);
    if (known) return fail(`Ten ${input.phone && known.phone === input.phone ? "numer" : "e-mail"} ma już ${known.name}.`, 409, { known });
    const { data, error } = await supabase.from("clients").insert({ ...clientRow(input), organization_id: organizationId, created_by: userId, marketing_consent_at: input.marketing ? new Date().toISOString() : null }).select("id").single();
    return error || !data ? fail("Nie udało się zapisać klienta. Spróbuj ponownie.", 503) : NextResponse.json({ id: data.id }, { status: 201 });
  }
  // Import: pomijamy osoby, które są już w kartotece (ten sam telefon lub e-mail). Niczego nie nadpisujemy.
  const known = await knownContacts(supabase, organizationId);
  if (!known) return fail("Nie udało się sprawdzić kartoteki. Spróbuj ponownie.", 503);
  const { phones, emails } = known;
  const rows = parsed.data.rows.flatMap(item => {
    const phone = normalizePhone(item.phone) || null, email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.email) ? item.email.toLowerCase() : null;
    if ((phone && phones.has(phone)) || (email && emails.has(email))) return [];
    if (phone) phones.add(phone); if (email) emails.add(email);
    return [{ organization_id: organizationId, created_by: userId, source: "import", name: item.name, phone, email, notes: item.notes }];
  });
  for (let index = 0; index < rows.length; index += 500) {
    const { error } = await supabase.from("clients").insert(rows.slice(index, index + 500));
    if (error) return fail(index ? `Zapisano ${index} klientów, reszta się nie udała. Wklej listę jeszcze raz: powtórzenia pominiemy.` : "Nie udało się zapisać klientów. Spróbuj ponownie.", 503);
  }
  return NextResponse.json({ added: rows.length, skipped: parsed.data.rows.length - rows.length }, { status: 201 });
}
