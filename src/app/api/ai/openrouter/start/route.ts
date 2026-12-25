import { NextRequest, NextResponse } from "next/server";
import { getAiKnowledgeActor } from "@/lib/ai/knowledge-actor";
import { hasByokAiFeatureAccess } from "@/lib/ai/provider";
import { isAiProviderKeyringReady } from "@/lib/ai/provider-vault.mjs";
import { OAUTH_CALLBACK_PATH, OAUTH_COOKIE, buildAuthorizeUrl, createPkcePair, encodeOauthCookie } from "@/lib/ai/openrouter-oauth.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const back = (request: NextRequest, query: string) => NextResponse.redirect(new URL(`/integrations?${query}#model-ai`, request.url));

/** „Połącz AI”: przekierowanie na logowanie OpenRouter z PKCE. */
export async function GET(request: NextRequest) {
  const actor = await getAiKnowledgeActor();
  if (!actor.ok) return actor.status === 401 ? NextResponse.redirect(new URL("/", request.url)) : back(request, "ai=error&reason=role");
  if (!isAiProviderKeyringReady()) return back(request, "ai=error&reason=setup");
  if (!await hasByokAiFeatureAccess(actor.organizationId, actor.user.id)) return back(request, "ai=error&reason=feature");
  const { verifier, challenge, state } = createPkcePair();
  const callbackUrl = new URL(OAUTH_CALLBACK_PATH, request.url).toString();
  const response = NextResponse.redirect(buildAuthorizeUrl({ callbackUrl, challenge, state }));
  response.cookies.set(OAUTH_COOKIE, encodeOauthCookie({ verifier, state, organizationId: actor.organizationId, userId: actor.user.id }), {
    httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", path: OAUTH_CALLBACK_PATH, maxAge: 900,
  });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
