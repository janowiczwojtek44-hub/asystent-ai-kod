import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createServiceClient } from "@/lib/supabase/service";
import { decryptOAuthTokens } from "@/lib/integrations/token-vault.mjs";
import { discoverMetaPages, getMetaGrantedPermissions, MetaGraphError } from "@/lib/integrations/meta-graph.mjs";
import { diagnoseInstagram } from "@/lib/integrations/meta-diagnosis.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Sprawdza u Meta, dlaczego Instagram jest (albo nie jest) dostępny:
 * przyznane uprawnienia i konta Instagram przypięte do stron. Nie zwraca tokenów.
 */
export async function GET() {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Zaloguj się ponownie." }, { status: 401 });
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") return NextResponse.json({ error: "Wybierz aktywną firmę." }, { status: 409 });
  if (!["owner", "admin"].includes(membership.membership.role)) return NextResponse.json({ error: "Połączeniami Meta zarządza właściciel lub administrator." }, { status: 403 });
  const organizationId = membership.membership.organization_id;
  const service = createServiceClient();
  const key = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  if (!service || !key) return NextResponse.json({ error: "Brakuje konfiguracji serwera." }, { status: 503 });
  const { data: encrypted } = await service.rpc("get_meta_token_bundle", { target_organization_id: organizationId, actor_user_id: user.id });
  if (typeof encrypted !== "string") return NextResponse.json({ verdict: "not_connected" }, { headers: { "Cache-Control": "private, no-store" } });
  const version = process.env.META_GRAPH_API_VERSION?.trim() || "v27.0";
  try {
    const tokens = decryptOAuthTokens(encrypted, key, `${organizationId}:meta`);
    const accessToken = String(tokens.access_token || "");
    const [permissions, { pages }] = await Promise.all([getMetaGrantedPermissions(accessToken, { version }), discoverMetaPages(accessToken, { version })]);
    const result = diagnoseInstagram(permissions, pages.map(page => ({ name: page.name, instagramUsername: page.instagramAccount ? page.instagramAccount.username || "konto Instagram" : null })));
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof MetaGraphError && error.providerCode === 190) await service.rpc("mark_meta_reauthorization_required", { target_organization_id: organizationId });
    return NextResponse.json({ verdict: "token_invalid" }, { headers: { "Cache-Control": "private, no-store" } });
  }
}
