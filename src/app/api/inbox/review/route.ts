import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasCustomerFeatureAccess } from "@/lib/admin/feature-access";
import { providerErrorMessage } from "@/lib/ai/provider";
import { hasSameOrigin } from "@/lib/http";
import { getInboxActor } from "@/lib/inbox/actor";
import { runInboxQueue } from "@/lib/inbox/processor";
import { askForDrafts, loadReview, startReview, stepReview } from "@/lib/inbox/review-server";
import { createServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({ action: z.enum(["start", "again", "step", "drafts", "draft"]) });
/** Kłopot z jedną wiadomością, a nie z całym AI: następna może się udać. */
const ONE_MESSAGE = new Set(["invalid_ai_output", "provider_invalid_output", "provider_empty_response", "provider_timeout"]);
const answer = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function enter() {
  const context = await getInboxActor();
  if (!context.ok) return { error: answer({ error: context.message }, context.status) };
  const { client, organizationId, userId } = context.actor, service = createServiceClient();
  if (!service) return { error: answer({ error: "Usługa skrzynki jest niedostępna." }, 503) };
  if (!await hasCustomerFeatureAccess(client, userId, organizationId, "gmail")) return { error: answer({ error: "Twój plan nie obejmuje Skrzynki. Zmienisz go w zakładce „Plany i cennik”." }, 403) };
  return { client, organizationId, userId, service, state: async () => ({ state: await loadReview(client, service, organizationId) }) };
}
const unavailable = () => answer({ error: "Nie udało się wczytać wyniku. Spróbuj ponownie za chwilę." }, 503);

export async function GET() {
  const firm = await enter();
  if (firm.error) return firm.error;
  try { return answer(await firm.state()); } catch { return unavailable(); }
}

/**
 * Przegląd idzie krokami, a po każdym wraca cały stan ekranu. „start” i „again” ustawiają go w kolejce, „step” robi jeden krok,
 * „drafts” zapisuje prośbę o szkice, a „draft” to jedno zapytanie do AI: segreguje wiadomości albo pisze jedną odpowiedź.
 */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return answer({ error: "Nieprawidłowe źródło żądania." }, 403);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return answer({ error: "Nieprawidłowe polecenie." }, 400);
  const firm = await enter();
  if (firm.error) return firm.error;
  const { service, organizationId, userId } = firm, { action } = parsed.data;
  try {
    if (action === "start" || action === "again") {
      const started = await startReview(service, organizationId, action === "again");
      if (started === "no_mailbox") return answer({ error: "Najpierw połącz skrzynkę e-mail w Integracjach." }, 409);
      return started === "started" ? answer(await firm.state()) : unavailable();
    }
    if (action === "drafts") return await askForDrafts(service, organizationId) ? answer(await firm.state()) : unavailable();
    if (action === "step") {
      const step = await stepReview(service, organizationId, userId);
      return answer({ ...await firm.state(), moved: Boolean(step) });
    }
    const result = await runInboxQueue(service, { signal: request.signal, organizationId }), code = result && !result.ok ? String(result.outcome) : "";
    return answer({ ...await firm.state(), more: Boolean(result) && (!code || ONE_MESSAGE.has(code)), problem: code ? providerErrorMessage(code, { queued: true }) : "" });
  } catch { return unavailable(); }
}
