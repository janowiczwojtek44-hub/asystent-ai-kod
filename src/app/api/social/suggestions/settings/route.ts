import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { hasSameOrigin } from "@/lib/http";
import { nextSuggestionRun } from "@/lib/social/suggestion-schedule.mjs";
import { createServiceClient } from "@/lib/supabase/service";

const schema = z.object({ enabled: z.boolean(), acknowledgeScheduledCosts: z.boolean(), intervalDays: z.number().int().min(1).max(30), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), timezone: z.string().min(1).max(80), platforms: z.array(z.enum(["facebook", "instagram"])).min(1).max(2).refine(values => new Set(values).size === values.length), perPlatform: z.number().int().min(1).max(5), runNow: z.boolean().optional() });

async function context() {
  const supabase = await createClient();
  if (!supabase) return { response: NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 }) };
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { response: NextResponse.json({ error: "Zaloguj się." }, { status: 401 }) };
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") return { response: NextResponse.json({ error: "Nie udało się ustalić aktywnej firmy." }, { status: membership.kind === "ambiguous" ? 409 : 403 }) };
  return { supabase, user, org: membership.membership.organization_id, role: membership.membership.role };
}

export async function GET() {
  const ctx = await context();
  if ("response" in ctx) return ctx.response;
  const { data, error } = await ctx.supabase.from("organization_social_settings").select("suggestions_enabled,suggestions_interval_days,suggestions_generation_time,suggestions_timezone,suggestions_platforms,suggestions_per_platform,suggestions_next_run_at,suggestions_last_run_at,suggestions_last_error_code").eq("organization_id", ctx.org).maybeSingle();
  if (error || !data) return NextResponse.json({ error: "Nie udało się odczytać harmonogramu propozycji." }, { status: 503 });
  return NextResponse.json({ settings: data, canManage: ["owner", "admin"].includes(ctx.role) });
}

export async function PATCH(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Sprawdź ustawienia harmonogramu." }, { status: 400 });
  if (parsed.data.enabled && !parsed.data.acknowledgeScheduledCosts) return NextResponse.json({ error: "Potwierdź, że włączony harmonogram może naliczać opłaty dostawcy API." }, { status: 400 });
  let nextAt: string | null = null;
  // „Przygotuj teraz”: termin na teraz, harmonogram (co minutę) podejmie zadanie i wyliczy kolejny termin.
  try { if (parsed.data.enabled) nextAt = parsed.data.runNow ? new Date().toISOString() : nextSuggestionRun({ intervalDays: parsed.data.intervalDays, localTime: parsed.data.time, timezone: parsed.data.timezone }); }
  catch { return NextResponse.json({ error: "Nieprawidłowa strefa czasowa lub czas." }, { status: 400 }); }
  const ctx = await context();
  if ("response" in ctx) return ctx.response;
  if (!["owner", "admin"].includes(ctx.role)) return NextResponse.json({ error: "Tylko właściciel lub administrator może zmieniać harmonogram." }, { status: 403 });
  const { data, error } = await ctx.supabase.from("organization_social_settings").update({
    suggestions_enabled: parsed.data.enabled, suggestions_interval_days: parsed.data.intervalDays,
    suggestions_generation_time: parsed.data.time, suggestions_timezone: parsed.data.timezone,
    suggestions_platforms: parsed.data.platforms, suggestions_per_platform: parsed.data.perPlatform,
    suggestions_next_run_at: nextAt, suggestions_updated_by: ctx.user.id,
    suggestions_last_error_code: null, updated_at: new Date().toISOString(),
  }).eq("organization_id", ctx.org).select("suggestions_enabled,suggestions_interval_days,suggestions_generation_time,suggestions_timezone,suggestions_platforms,suggestions_per_platform,suggestions_next_run_at,suggestions_last_run_at,suggestions_last_error_code").maybeSingle();
  if (error || !data) return NextResponse.json({ error: "Nie udało się zapisać harmonogramu." }, { status: 503 });
  if (!data.suggestions_enabled) {
    const service = createServiceClient();
    if (!service) return NextResponse.json({ error: "Harmonogram wyłączono, ale nie udało się potwierdzić zatrzymania kolejki." }, { status: 503 });
    const { error: cancelError } = await service.rpc("cancel_disabled_ai_suggestion_jobs", { target_organization_id: ctx.org });
    if (cancelError) return NextResponse.json({ error: "Harmonogram wyłączono, ale nie udało się zatrzymać oczekujących zadań." }, { status: 503 });
  }
  return NextResponse.json({ settings: data });
}
