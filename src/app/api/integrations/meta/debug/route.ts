import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createServiceClient } from "@/lib/supabase/service";
import { decryptOAuthTokens, isValidEncryptionKey } from "@/lib/integrations/token-vault.mjs";
import { discoverMetaPages, getMetaGranularScopes, getMetaPermissionStatuses, MetaGraphError } from "@/lib/integrations/meta-graph.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "private, no-store" };

/**
 * Diagnostyka połączenia Facebooka dla właściciela firmy: co Meta zwraca dla zapisanego tokenu.
 * Zwraca uprawnienia (me/permissions), granular_scopes z debug_token oraz strony z me/accounts
 * (i z portfolio firmowego, gdy me/accounts jest puste) z ich zadaniami. Nigdy nie zwraca tokenów.
 */
export async function GET() {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503, headers: noStore });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Zaloguj się ponownie." }, { status: 401, headers: noStore });
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") return NextResponse.json({ error: "Wybierz aktywną firmę." }, { status: 409, headers: noStore });
  if (membership.membership.role !== "owner") return NextResponse.json({ error: "Diagnostykę Facebooka widzi tylko właściciel firmy." }, { status: 403, headers: noStore });
  const organizationId = membership.membership.organization_id;
  const service = createServiceClient();
  const key = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  const appId = process.env.META_APP_ID?.trim() || "";
  const appSecret = process.env.META_APP_SECRET?.trim() || "";
  if (!service || !isValidEncryptionKey(key)) return NextResponse.json({ error: "Brakuje konfiguracji serwera." }, { status: 503, headers: noStore });
  const { data: encrypted } = await service.rpc("get_meta_token_bundle", { target_organization_id: organizationId, actor_user_id: user.id });
  if (typeof encrypted !== "string") return NextResponse.json({ status: "not_connected" }, { headers: noStore });
  const version = process.env.META_GRAPH_API_VERSION?.trim() || "v27.0";
  let accessToken = "";
  try {
    accessToken = String(decryptOAuthTokens(encrypted, key, `${organizationId}:meta`).access_token || "");
  } catch {
    return NextResponse.json({ status: "token_unreadable" }, { headers: noStore });
  }
  const failure = (error: unknown) => error instanceof MetaGraphError ? { error: error.code, providerCode: error.providerCode } : { error: "unknown" };
  const [permissions, debugToken, discovery] = await Promise.all([
    getMetaPermissionStatuses(accessToken, { version }).catch(failure),
    getMetaGranularScopes(accessToken, { appId, appSecret }, { version }).catch(failure),
    discoverMetaPages(accessToken, { version }).catch(failure),
  ]);
  const tokenRejected = [permissions, debugToken, discovery].some(result => "providerCode" in result && result.providerCode === 190);
  if (tokenRejected) await service.rpc("mark_meta_reauthorization_required", { target_organization_id: organizationId });
  return NextResponse.json({
    status: tokenRejected ? "token_invalid" : "connected",
    permissions,
    debugToken,
    pages: "pages" in discovery ? {
      source: discovery.source,
      count: discovery.pages.length,
      businessCount: discovery.businessCount,
      businessError: discovery.businessError || null,
      items: discovery.pages.map(page => ({ id: page.id, name: page.name, tasks: page.tasks, instagram: page.instagramAccount?.username || null })),
    } : discovery,
  }, { headers: noStore });
}
