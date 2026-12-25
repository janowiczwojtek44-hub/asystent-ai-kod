import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createServiceClient } from "@/lib/supabase/service";
import { decryptOAuthTokens, isValidEncryptionKey } from "@/lib/integrations/token-vault.mjs";
import { revokeMetaPermissions } from "@/lib/integrations/meta-graph.mjs";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.redirect(new URL("/integrations?error=meta_disconnect", request.url), 303);
  const supabase = await createClient();
  if (!supabase) return NextResponse.redirect(new URL("/integrations?error=meta_disconnect", request.url), 303);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url), 303);
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single" || !(["owner", "admin"] as string[]).includes(membership.membership.role)) return NextResponse.redirect(new URL("/integrations?error=role", request.url), 303);
  const service = createServiceClient();
  if (!service) return NextResponse.redirect(new URL("/integrations?error=meta_configuration", request.url), 303);

  let revoked = false;
  const encryptionKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  const version = process.env.META_GRAPH_API_VERSION?.trim() || "v27.0";
  if (isValidEncryptionKey(encryptionKey)) {
    const { data: encrypted } = await service.rpc("get_meta_token_bundle", {
      target_organization_id: membership.membership.organization_id, actor_user_id: user.id,
    });
    if (typeof encrypted === "string") {
      try {
        const tokens = decryptOAuthTokens(encrypted, encryptionKey, `${membership.membership.organization_id}:meta`);
        revoked = await revokeMetaPermissions(tokens.access_token, { version }).catch(cause => {
          console.error("Meta permission revocation failed", { code: cause instanceof Error ? (cause as { code?: string }).code || cause.name : "unknown" });
          return false;
        });
      } catch { revoked = false; }
    }
  }
  // disconnect_meta usuwa token, wybraną stronę, listę stron z Instagramem i wiersz połączenia,
  // więc po przekierowaniu karta pokazuje „Niepołączono”.
  const { error } = await service.rpc("disconnect_meta", {
    target_organization_id: membership.membership.organization_id, actor_user_id: user.id,
  });
  if (error) {
    console.error("Meta disconnect failed", { code: error.code });
    return NextResponse.redirect(new URL("/integrations?error=meta_disconnect", request.url), 303);
  }
  const query = revoked ? "disconnected=meta" : "disconnected=meta&revocation=pending";
  return NextResponse.redirect(new URL(`/integrations?${query}`, request.url), 303);
}
