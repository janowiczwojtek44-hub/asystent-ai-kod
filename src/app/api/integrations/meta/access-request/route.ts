import { NextRequest, NextResponse } from "next/server";
import { getInboxActor } from "@/lib/inbox/actor";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { facebookProfileUrlHint, normalizeFacebookProfileUrl } from "@/lib/integrations/meta-access.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Krok 2 Facebooka: firma wysyła link do profilu, który mamy dodać jako testera aplikacji Meta.
 * Zapis robi serwer po sprawdzeniu, że to właściciel lub administrator firmy.
 */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Odśwież stronę i spróbuj ponownie." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.status === 403 ? "Facebook może połączyć tylko właściciel lub administrator firmy." : context.message }, { status: context.status });
  const body = await request.json().catch(() => null) as { profileUrl?: unknown } | null;
  const profileUrl = normalizeFacebookProfileUrl(body?.profileUrl);
  if (!profileUrl) return NextResponse.json({ error: facebookProfileUrlHint(body?.profileUrl) }, { status: 400 });
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Nie udało się zapisać. Spróbuj za chwilę." }, { status: 503 });
  const { data: existing } = await service.from("meta_access_requests").select("profile_url,status")
    .eq("organization_id", context.actor.organizationId).maybeSingle();
  // Ten sam, już zaproszony profil zostaje zaproszony — nie cofamy zaproszenia.
  if (existing?.status === "invited" && existing.profile_url === profileUrl) return NextResponse.json({ status: "invited", profileUrl });
  const { error } = await service.from("meta_access_requests").upsert({
    organization_id: context.actor.organizationId, profile_url: profileUrl, status: "pending",
    requested_by: context.actor.userId, requested_at: new Date().toISOString(), invited_at: null, invited_by: null,
  }, { onConflict: "organization_id" });
  if (error) {
    console.error("Meta access request failed", { code: error.code });
    return NextResponse.json({ error: "Nie udało się zapisać zgłoszenia. Spróbuj za chwilę." }, { status: 503 });
  }
  return NextResponse.json({ status: "pending", profileUrl });
}
