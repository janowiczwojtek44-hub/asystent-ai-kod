import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { hoursProblem, hoursText } from "@/lib/company/first-steps.mjs";
import { normalizeWebsiteUrl } from "@/lib/company/website-url.mjs";
import { hasSameOrigin } from "@/lib/http";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createClient } from "@/lib/supabase/server";
import { firstIssue } from "@/lib/validation";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const TRY_AGAIN = "Nie udało się zapisać danych firmy. Spróbuj ponownie za chwilę.";
const text = (limit: number, name: string) => z.string().trim().max(limit, `${name}: skróć tekst do ${limit} znaków.`);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Podaj godziny w formacie 9:00.");
const schema = z.object({
  business_name: text(120, "Nazwa firmy").min(1, "Podaj nazwę firmy."),
  industry: text(120, "Branża"), description: text(2000, "Opis firmy"), offerings: text(4000, "Oferta"), prices: text(2000, "Ceny"), additional_info: text(2000, "Dodatkowe informacje"),
  address: text(500, "Adres"), phone: text(80, "Telefon"), business_email: z.union([z.literal(""), z.email().max(254)], { error: "Popraw adres e-mail firmy." }),
  website_url: z.string().trim().max(500).transform((value, context) => {
    try { return normalizeWebsiteUrl(value); }
    catch { context.addIssue({ code: "custom", message: "Popraw adres strony internetowej." }); return z.NEVER; }
  }),
  hours: z.array(z.object({ weekday: z.number().int().min(1).max(7), is_open: z.boolean(), opens_at: time, closes_at: time })).length(7),
}).superRefine((value, context) => {
  if (new Set(value.hours.map(day => day.weekday)).size !== 7) context.addIssue({ code: "custom", message: "Podaj każdy dzień tygodnia raz." });
  const problem = hoursProblem(value.hours);
  if (problem) context.addIssue({ code: "custom", message: problem });
});

/** Zapis pierwszych kroków. Uprawnienia sprawdza też funkcja w bazie: zapisuje tylko właściciel albo administrator tej firmy. */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const supabase = await createClient();
  if (!supabase) return fail(TRY_AGAIN, 503);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail("Zaloguj się ponownie, aby zapisać dane firmy.", 401);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstIssue(parsed.error, "Sprawdź wpisane dane."), 400);

  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind === "ambiguous") return fail("Należysz do kilku firm. Wybierz najpierw, którą ustawiasz.", 409);
  if (membership.kind !== "single") return fail("Nie znaleźliśmy firmy przypisanej do tego konta.", 403);
  if (!["owner", "admin"].includes(membership.membership.role)) return fail("Dane firmy zapisuje właściciel lub administrator.", 403);

  const { hours, ...profile } = parsed.data;
  const { error } = await supabase.rpc("complete_company_onboarding", {
    target_organization_id: membership.membership.organization_id, profile_data: { ...profile, opening_hours: hoursText(hours) }, hours_data: hours,
  });
  if (error) {
    console.error("Company onboarding save failed", { code: error.code });
    return error.code === "42501" ? fail("Dane firmy zapisuje właściciel lub administrator.", 403) : fail(TRY_AGAIN, 503);
  }
  return NextResponse.json({ ok: true });
}
