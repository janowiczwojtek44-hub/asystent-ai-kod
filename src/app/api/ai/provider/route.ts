import { NextRequest, NextResponse } from "next/server";

import { getAiKnowledgeActor } from "@/lib/ai/knowledge-actor";

import { createServiceClient } from "@/lib/supabase/service";

import { isAiProviderKeyringReady } from "@/lib/ai/provider-vault.mjs";

import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

async function actorResponse() {

  const actor = await getAiKnowledgeActor();

  if (!actor.ok) return { response: NextResponse.json({ error: actor.message }, { status: actor.status }) };

  const service = createServiceClient();

  if (!service) return { response: NextResponse.json({ error: "Usługa konfiguracji AI jest niedostępna." }, { status: 503 }) };

  return { actor, service };

}

export async function GET() {

  const contextValue = await actorResponse();

  if ("response" in contextValue) return contextValue.response;

  const { actor, service } = contextValue;

  const [{ data: row }, { count }] = await Promise.all([

    service.from("organization_ai_providers").select("provider,model,connection_status,last_tested_at,last_used_at,last_error_code,updated_at").eq("organization_id", actor.organizationId).eq("provider", "openrouter").maybeSingle(),

    service.from("ai_usage").select("id", { count: "exact", head: true }).eq("organization_id", actor.organizationId).eq("provider", "openrouter"),

  ]);

  return NextResponse.json({ configured: Boolean(row), provider: row?.provider ?? null, model: row?.model ?? null,

    status: row?.connection_status ?? "not_configured", lastTestedAt: row?.last_tested_at ?? null,

    lastUsedAt: row?.last_used_at ?? null, lastErrorCode: row?.last_error_code ?? null, requestCount: count ?? 0,

    encryptionReady: isAiProviderKeyringReady() }, { headers: { "Cache-Control": "private, no-store" } });

}

export async function PUT(request: NextRequest) {

  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });

  return NextResponse.json({ error: "Ten endpoint został zastąpiony. Użyj konfiguracji dostawcy z jawną zgodą kosztową." }, { status: 410 });

}

export async function DELETE(request: NextRequest) {

  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });

  return NextResponse.json({ error: "Ten endpoint został zastąpiony. Usuń klucz w ustawieniach dostawców AI." }, { status: 410 });

}

