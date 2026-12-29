import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { hasSameOrigin } from "@/lib/http";
import { firstIssue } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function context() {
  const db = await createClient();
  if (!db) return { response: NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 }) };
  const { data: { user } } = await db.auth.getUser();
  if (!user) return { response: NextResponse.json({ error: "Zaloguj się ponownie." }, { status: 401 }) };
  const membership = await getSingleOrganizationMembership(db, user.id);
  if (membership.kind !== "single") return { response: NextResponse.json({ error: membership.kind === "ambiguous" ? "Wybierz aktywną firmę." : "Nie udało się ustalić organizacji." }, { status: membership.kind === "ambiguous" ? 409 : 403 }) };
  return { db, user, organizationId: membership.membership.organization_id, role: membership.membership.role };
}

export async function GET() {
  const ctx = await context();
  if ("response" in ctx) return ctx.response;
  const [{ data: settings, error: settingsError }, { data: runs, error: runsError }, { data: gmail }] = await Promise.all([
    ctx.db.from("organization_automation_settings").select("*").eq("organization_id", ctx.organizationId).eq("automation_key", "gmail_monitor").maybeSingle(),
    ctx.db.from("automation_runs").select("id,automation_key,scheduled_for,status,items_found,items_processed,error_code,started_at,completed_at,details").eq("organization_id", ctx.organizationId).order("started_at", { ascending: false }).limit(30),
    ctx.db.from("organization_integrations").select("connection_status,provider_account_email").eq("organization_id", ctx.organizationId).eq("provider", "google_gmail").maybeSingle(),
  ]);
  if (settingsError || runsError) return NextResponse.json({ error: "Brakuje migracji silnika automatyzacji lub nie można pobrać historii." }, { status: 503 });
  return NextResponse.json({
    settings: settings || { automation_key: "gmail_monitor", enabled: false, mode: "off", interval_minutes: 120, timezone: "Europe/Warsaw", weekdays: [1,2,3,4,5,6,7], active_start: "08:00:00", active_end: "20:00:00", quiet_hours_enabled: true, quiet_start: "20:00:00", quiet_end: "08:00:00", ai_provider_consent: false, ai_cost_consent: false, automation_consent: false, publish_consent: false, send_consent: false, next_run_at: null, last_run_at: null, last_status: null, last_error_code: null },
    runs: runs || [], canManage: ["owner", "admin"].includes(ctx.role), gmailConnected: gmail?.connection_status === "connected", gmailEmail: gmail?.provider_account_email || null,
  }, { headers: { "Cache-Control": "private, no-store" } });
}

const schema = z.object({
  enabled: z.boolean(), mode: z.enum(["off", "monitor", "prepare"]), intervalMinutes: z.number().int().min(1).max(1440),
  timezone: z.string().trim().min(1).max(80), weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  activeStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), activeEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  quietHoursEnabled: z.boolean(), quietStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), quietEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  aiProviderConsent: z.boolean(), aiCostConsent: z.boolean(), automationConsent: z.boolean(),
}).refine(value => new Set(value.weekdays).size === value.weekdays.length, { message: "Dni tygodnia nie mogą się powtarzać." })
  .refine(value => value.activeStart < value.activeEnd, { message: "Początek okna aktywności musi być wcześniejszy od końca." });

export async function PUT(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error, "Sprawdź harmonogram.") }, { status: 400 });
  try { new Intl.DateTimeFormat("pl-PL", { timeZone: parsed.data.timezone }); }
  catch { return NextResponse.json({ error: "Nieprawidłowa strefa czasowa." }, { status: 400 }); }
  const ctx = await context();
  if ("response" in ctx) return ctx.response;
  if (!["owner", "admin"].includes(ctx.role)) return NextResponse.json({ error: "Tylko właściciel lub administrator może zmieniać automatyzacje." }, { status: 403 });
  const { data, error } = await ctx.db.rpc("save_automation_settings", {
    actor_user_id: ctx.user.id, target_organization_id: ctx.organizationId, target_automation_key: "gmail_monitor",
    target_enabled: parsed.data.enabled, target_mode: parsed.data.enabled ? parsed.data.mode : "off",
    target_interval_minutes: parsed.data.intervalMinutes, target_timezone: parsed.data.timezone, target_weekdays: parsed.data.weekdays,
    target_active_start: `${parsed.data.activeStart}:00`, target_active_end: `${parsed.data.activeEnd}:00`,
    target_quiet_enabled: parsed.data.quietHoursEnabled, target_quiet_start: `${parsed.data.quietStart}:00`, target_quiet_end: `${parsed.data.quietEnd}:00`,
    target_ai_provider_consent: parsed.data.enabled && parsed.data.mode === "prepare" && parsed.data.aiProviderConsent,
    target_ai_cost_consent: parsed.data.enabled && parsed.data.mode === "prepare" && parsed.data.aiCostConsent,
    target_automation_consent: parsed.data.enabled && parsed.data.automationConsent,
  });
  if (error) {
    const status = error.code === "42501" ? 403 : error.code === "55000" ? 409 : error.code === "22023" ? 400 : 503;
    return NextResponse.json({ error: error.code === "55000" ? "Podłącz Gmail przed włączeniem automatyzacji." : error.code === "42501" ? "Wymagana jest osobna zgoda na automatyzację oraz zgoda AI i kosztowa dla trybu przygotowania." : "Nie udało się zapisać harmonogramu." }, { status });
  }
  return NextResponse.json({ settings: data });
}
