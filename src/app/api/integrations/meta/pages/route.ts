import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { createServiceClient } from "@/lib/supabase/service";
import { hasSameOrigin } from "@/lib/http";
import { hasCustomerFeatureAccess, META_FEATURES } from "@/lib/admin/feature-access";
import { canPublishToMetaPage } from "@/lib/integrations/meta-graph.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function getActor() {
  const supabase = await createClient();
  if (!supabase) return { error: NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 }) };
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Zaloguj się ponownie." }, { status: 401 }) };
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") return { error: NextResponse.json({ error: membership.kind === "ambiguous" ? "Wybierz aktywną firmę." : "Nie udało się ustalić firmy." }, { status: membership.kind === "ambiguous" ? 409 : 403 }) };
  if (!(["owner", "admin"] as string[]).includes(membership.membership.role)) return { error: NextResponse.json({ error: "Połączeniami Meta zarządza właściciel lub administrator." }, { status: 403 }) };
  if (!await hasCustomerFeatureAccess(supabase, user.id, membership.membership.organization_id, META_FEATURES)) return { error: NextResponse.json({ error: "Twój plan nie obejmuje Facebooka i Instagrama." }, { status: 403 }) };
  return { supabase, user, organizationId: membership.membership.organization_id };
}

export async function GET() {
  if (!arePublicConnectorsEnabled()) return NextResponse.json({ error: "public_mvp_unavailable" }, { status: 503 });
  const actor = await getActor();
  if ("error" in actor) return actor.error;
  const { data, error } = await actor.supabase.from("organization_meta_pages")
    .select("page_id,page_name,page_tasks,instagram_account_id,instagram_username,is_available,updated_at")
    .eq("organization_id", actor.organizationId).eq("is_available", true).order("page_name");
  if (error) return NextResponse.json({ error: "Nie udało się odczytać stron Meta." }, { status: 503 });
  const { data: integration } = await actor.supabase.from("organization_integrations")
    .select("selected_meta_page_id,connection_status").eq("organization_id", actor.organizationId).eq("provider", "meta").maybeSingle();
  return NextResponse.json({
    pages: (data || []).map(page => ({
      id: page.page_id, name: page.page_name, tasks: page.page_tasks,
      instagramAccountId: page.instagram_account_id, instagramUsername: page.instagram_username,
      canPublish: canPublishToMetaPage(page.page_tasks),
    })),
    selectedPageId: integration?.selected_meta_page_id || null,
    status: integration?.connection_status || "not_connected",
  });
}

const selectionSchema = z.object({ pageId: z.string().regex(/^[0-9]{1,40}$/) });
export async function POST(request: NextRequest) {
  if (!arePublicConnectorsEnabled()) return NextResponse.json({ error: "public_mvp_unavailable" }, { status: 503 });
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsed = selectionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Wybierz prawidłową stronę Meta." }, { status: 400 });
  const actor = await getActor();
  if ("error" in actor) return actor.error;
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Brakuje serwerowego klucza Supabase." }, { status: 503 });
  console.info("Meta page selection", { pageId: parsed.data.pageId });
  const { error } = await service.rpc("select_meta_page", {
    target_organization_id: actor.organizationId,
    actor_user_id: actor.user.id,
    target_page_id: parsed.data.pageId,
  });
  if (error) console.error("Meta page selection failed", { code: error.code });
  // Jedna strona, jedna skrzynka: inaczej nie wiadomo, kto ma odpisać klientowi.
  if (error?.code === "23505") return NextResponse.json({ error: "Tę stronę obsługuje już inne konto w aplikacji. Odłącz ją tam albo napisz do nas, a pomożemy." }, { status: 409 });
  if (error) return NextResponse.json({ error: error.code === "42501" ? "Ta strona nie jest dostępna do publikowania." : "Nie udało się wybrać strony." }, { status: error.code === "42501" ? 403 : 409 });
  return NextResponse.json({ selectedPageId: parsed.data.pageId });
}
