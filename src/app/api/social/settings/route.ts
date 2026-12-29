import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { hasSameOrigin } from "@/lib/http";

const updateSchema = z.object({ publicationMode: z.enum(["manual", "approval", "automatic"]) });

async function getContext() {
  const supabase = await createClient();
  if (!supabase) return { response: NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 }) };
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { response: NextResponse.json({ error: "Zaloguj się." }, { status: 401 }) };
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") {
    return { response: NextResponse.json({ error: membership.kind === "ambiguous" ? "Wybierz aktywną firmę." : "Nie udało się ustalić firmy." }, { status: membership.kind === "ambiguous" ? 409 : 403 }) };
  }
  return { supabase, user, organizationId: membership.membership.organization_id, role: membership.membership.role };
}

export async function GET() {
  const context = await getContext();
  if ("response" in context) return context.response;
  const { data, error } = await context.supabase.from("organization_social_settings")
    .select("publication_mode,automation_enabled,platform_modes")
    .eq("organization_id", context.organizationId).maybeSingle();
  if (error || !data) return NextResponse.json({ error: "Nie udało się odczytać ustawień publikacji. Sprawdź migrację 0008." }, { status: 503 });
  return NextResponse.json({ settings: data, canManage: ["owner", "admin"].includes(context.role) });
}

export async function PATCH(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Wybierz poprawny tryb pracy." }, { status: 400 });
  const context = await getContext();
  if ("response" in context) return context.response;
  if (!["owner", "admin"].includes(context.role)) return NextResponse.json({ error: "Tylko właściciel lub administrator może zmieniać tryb publikacji." }, { status: 403 });
  if (parsed.data.publicationMode === "automatic") {
    return NextResponse.json({ error: "Automatyczna publikacja będzie dostępna po skonfigurowaniu harmonogramu serwerowego i oficjalnej integracji platformy." }, { status: 409 });
  }
  const { data, error } = await context.supabase.from("organization_social_settings")
    .update({ publication_mode: parsed.data.publicationMode, automation_enabled: false, updated_at: new Date().toISOString() })
    .eq("organization_id", context.organizationId)
    .select("publication_mode,automation_enabled,platform_modes")
    .maybeSingle();
  if (error || !data) {
    console.error("Social publication mode update failed", { code: error?.code });
    return NextResponse.json({ error: "Nie udało się zapisać trybu publikacji." }, { status: 503 });
  }
  return NextResponse.json({ settings: data });
}
