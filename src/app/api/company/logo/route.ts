import { NextResponse, type NextRequest } from "next/server";
import { imageKind, LOGO_BUCKET, logoHref, MAX_LOGO_BYTES } from "@/lib/company/logo.mjs";
import { hasSameOrigin } from "@/lib/http";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

async function getManager() {
  const supabase = await createClient();
  if (!supabase) return { response: fail("Usługa jest chwilowo niedostępna.", 503) };
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { response: fail("Zaloguj się ponownie.", 401) };
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") return { response: fail("Wybierz aktywną firmę.", 409) };
  if (!["owner", "admin"].includes(membership.membership.role)) return { response: fail("Logo może zmienić właściciel lub administrator firmy.", 403) };
  const organizationId = membership.membership.organization_id;
  const { data } = await supabase.from("business_profiles").select("logo_path").eq("organization_id", organizationId).maybeSingle<{ logo_path: string | null }>();
  return { supabase, organizationId, previous: data?.logo_path || "" };
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  if (Number(request.headers.get("content-length")) > MAX_LOGO_BYTES) return fail("Plik z logo jest za duży.", 413);
  const manager = await getManager();
  if (manager.response) return manager.response;
  const bytes = new Uint8Array(await request.arrayBuffer()), kind = imageKind(bytes);
  if (bytes.length > MAX_LOGO_BYTES) return fail("Plik z logo jest za duży.", 413);
  if (!kind) return fail("To nie jest obrazek PNG ani JPG.", 400);

  const { supabase, organizationId, previous } = manager, files = supabase.storage.from(LOGO_BUCKET);
  const path = `${organizationId}/logo-${crypto.randomUUID()}.${kind}`;
  const { error: uploadError } = await files.upload(path, bytes, { contentType: kind === "png" ? "image/png" : "image/jpeg", upsert: false });
  if (uploadError) return fail("Nie udało się zapisać logo. Spróbuj ponownie za chwilę.", 503);
  const { data, error } = await supabase.from("business_profiles").update({ logo_path: path }).eq("organization_id", organizationId).select("logo_path").maybeSingle();
  if (error || !data) { await files.remove([path]); return fail("Nie udało się zapisać logo. Spróbuj ponownie za chwilę.", 503); }
  if (previous) await files.remove([previous]);
  return NextResponse.json({ logoUrl: logoHref(path) });
}

export async function DELETE(request: NextRequest) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const manager = await getManager();
  if (manager.response) return manager.response;
  const { supabase, organizationId, previous } = manager;
  const [profile, link] = await Promise.all([
    supabase.from("business_profiles").update({ logo_path: null }).eq("organization_id", organizationId).select("organization_id").maybeSingle(),
    // Wcześniej logo podawało się linkiem w ustawieniach ofert. Bez tego stare logo wróciłoby po usunięciu nowego.
    supabase.from("quote_settings").update({ logo_url: null }).eq("organization_id", organizationId),
  ]);
  if (profile.error || !profile.data || link.error) return fail("Nie udało się usunąć logo. Spróbuj ponownie za chwilę.", 503);
  if (previous) await supabase.storage.from(LOGO_BUCKET).remove([previous]);
  return NextResponse.json({ logoUrl: "" });
}
