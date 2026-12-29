import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createServiceClient } from "@/lib/supabase/service";
import { decryptOAuthTokens, isValidEncryptionKey } from "@/lib/integrations/token-vault.mjs";
import { MetaGraphError, publishInstagramPhoto, publishMetaPagePhoto, publishMetaPageText } from "@/lib/integrations/meta-graph.mjs";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { hasSameOrigin } from "@/lib/http";
import { hasCustomerFeatureAccess } from "@/lib/admin/feature-access";
import { isOutage } from "@/lib/outage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const paramsSchema = z.object({ postId: z.string().uuid() });
type PageToken = { id: string; accessToken: string; instagramAccount?: { id: string } | null };
type TokenBundle = { pages?: PageToken[] };

export async function POST(request: NextRequest, { params }: { params: Promise<{ postId: string }> }) {
  if (!arePublicConnectorsEnabled()) return NextResponse.json({ error: "public_mvp_unavailable" }, { status: 503 });
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsedParams = paramsSchema.safeParse(await params);
  if (!parsedParams.success) return NextResponse.json({ error: "Nieprawidłowy identyfikator posta." }, { status: 400 });
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Zaloguj się ponownie." }, { status: 401 });
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") return NextResponse.json({ error: "Wybierz aktywną firmę." }, { status: membership.kind === "ambiguous" ? 409 : 403 });
  if (!( ["owner", "admin"] as string[]).includes(membership.membership.role)) return NextResponse.json({ error: "Publikacją zarządza właściciel lub administrator firmy." }, { status: 403 });
  if (!await hasCustomerFeatureAccess(supabase, user.id, membership.membership.organization_id, "social_publish")) return NextResponse.json({ error: "Moduł publikowania jest niedostępny dla tej organizacji." }, { status: 403 });
  const organizationId = membership.membership.organization_id;
  const service = createServiceClient();
  const encryptionKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  const version = process.env.META_GRAPH_API_VERSION?.trim() || "v27.0";
  if (!service || !isValidEncryptionKey(encryptionKey)) return NextResponse.json({ error: "Brakuje konfiguracji serwerowej Meta." }, { status: 503 });
  const { data: publicationRows, error: beginError } = await supabase.rpc("begin_manual_meta_publication", {
    target_organization_id: organizationId, target_post_id: parsedParams.data.postId,
  });
  if (beginError || !Array.isArray(publicationRows) || !publicationRows[0]) {
    const status = beginError?.code === "42501" ? 403 : beginError?.code === "23505" ? 409 : beginError?.code === "P0002" ? 409 : 400;
    return NextResponse.json({ error: beginError?.message?.includes("already queued") ? "Post jest już w trakcie publikacji lub został opublikowany." : "Post nie spełnia warunków publikacji albo konto Meta nie ma wymaganych uprawnień." }, { status });
  }
  const publication = publicationRows[0] as { publication_id: string; platform: "facebook" | "instagram"; post_body: string; page_id: string; instagram_account_id: string | null; media_asset_id: string | null };
  let busy = false;
  let completion: { result: "published" | "failed" | "unknown"; providerId?: string; code?: string };
  try {
    if (!service || !isValidEncryptionKey(encryptionKey)) throw new MetaGraphError("configuration", "Meta publishing is not configured.", { status: 503 });
    const { data: encrypted, error: tokenError } = await service.rpc("get_meta_token_bundle", { target_organization_id: organizationId, actor_user_id: user.id });
    if (tokenError || typeof encrypted !== "string") throw new MetaGraphError("reauthorization_required", "Reconnect Meta before publishing.", { status: 401 });
    const bundle = decryptOAuthTokens(encrypted, encryptionKey, `${organizationId}:meta`) as TokenBundle;
    const scopes = new Set(String((bundle as TokenBundle & { scope?: string }).scope || "").split(/\s+/));
    if (publication.platform === "instagram" && !scopes.has("instagram_content_publish")) throw new MetaGraphError("permission_denied", "Instagram publishing permission is missing.", { status: 403 });
    if (publication.platform === "facebook" && !scopes.has("pages_manage_posts")) throw new MetaGraphError("permission_denied", "Facebook Page publishing permission is missing.", { status: 403 });
    const page = bundle.pages?.find(item => item.id === publication.page_id && typeof item.accessToken === "string");
    if (!page) throw new MetaGraphError("reauthorization_required", "The selected Page token is missing. Reconnect Meta.", { status: 401 });
    let imageUrl: string | undefined;
    if (publication.media_asset_id) {
      const { data: asset, error: assetError } = await supabase.from("social_media_assets").select("storage_path,mime_type")
        .eq("organization_id", organizationId).eq("id", publication.media_asset_id).maybeSingle();
      if (assetError || !asset || asset.mime_type !== "image/jpeg") throw new MetaGraphError("invalid_media", "Meta manual publication currently accepts only one JPEG image.", { status: 400 });
      const { data: signed, error: signedError } = await supabase.storage.from("organization-media").createSignedUrl(asset.storage_path, 3600);
      if (signedError || !signed?.signedUrl || !signed.signedUrl.startsWith("https://")) throw new MetaGraphError("invalid_media", "Could not prepare a secure, temporary media URL.", { status: 400 });
      imageUrl = signed.signedUrl;
    }
    const options = { version };
    const posted = publication.platform === "facebook"
      ? imageUrl
        ? await publishMetaPagePhoto({ pageId: publication.page_id, pageAccessToken: page.accessToken, imageUrl, caption: publication.post_body }, options)
        : await publishMetaPageText({ pageId: publication.page_id, pageAccessToken: page.accessToken, message: publication.post_body }, options)
      : await publishInstagramPhoto({ instagramAccountId: publication.instagram_account_id || page.instagramAccount?.id || "", pageAccessToken: page.accessToken, imageUrl: imageUrl || "", caption: publication.post_body }, options);
    completion = { result: "published", providerId: posted.id };
  } catch (error) {
    const metaError = error instanceof MetaGraphError ? error : null;
    const outcome = metaError?.outcome || "permanent";
    busy = outcome === "retryable";
    // Facebook odrzucił token (kod 190): karta Facebooka pokaże „Błąd” i „Połącz ponownie”.
    if (metaError?.providerCode === 190 && service) await service.rpc("mark_meta_reauthorization_required", { target_organization_id: organizationId });
    completion = { result: outcome === "unknown" ? "unknown" : "failed", code: `${outcome === "unknown" ? "unknown:" : ""}${metaError?.code || "provider_error"}` };
  }
  const finish = async () => (await service.rpc("finish_manual_meta_publication", {
    target_publication_id: publication.publication_id, result: completion.result,
    provider_post_identifier: completion.providerId || null, failure_code: completion.code || null,
  })).error;
  let finishError = await finish();
  // Bez tego zapisu opublikowany post wyglądałby na niepewny i ktoś mógłby go opublikować drugi raz.
  for (const wait of [500, 2000]) {
    if (!isOutage(finishError)) break;
    await new Promise(resolve => setTimeout(resolve, wait));
    finishError = await finish();
  }
  if (finishError) {
    console.error("Meta publication result could not be recorded", { code: finishError.code, publicationId: publication.publication_id });
    return NextResponse.json({ error: "Wynik u dostawcy może być już opublikowany, ale nie udało się zapisać go w aplikacji. Sprawdź stronę przed ponowieniem.", outcome: "unknown" }, { status: 502 });
  }
  if (completion.result === "published") return NextResponse.json({ published: true, providerPostId: completion.providerId });
  return NextResponse.json({ error: completion.result === "unknown" ? "Wynik publikacji jest niepewny. Sprawdź konto Meta przed ponowieniem." : busy ? "Facebook jest chwilowo zajęty i post nie wyszedł. Spróbuj ponownie za kilka minut." : "Meta odrzuciła publikację. Sprawdź połączenie i wymagane uprawnienia.", outcome: completion.result }, { status: completion.result === "unknown" ? 502 : 400 });
}
