import type { ProviderId } from "@/lib/ai/provider-adapters.mjs";
import "server-only";
import { OWNER_ACTION_CODES } from "@/lib/ai/fallback.mjs";
import { createServiceClient } from "@/lib/supabase/service";

export type UsageEvent = {
  organizationId: string;
  userId: string;
  operation: "generation" | "revision" | "reply_suggestion" | "inbox_classification";
  feature?: "content_generation" | "social_post_revision" | "gmail_reply_suggestion" | "scheduled_social_suggestion" | "inbox_classification" | "unclassified";
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  status: "succeeded" | "failed";
  errorCode?: string;
  reservationId?: string;
  provider?: ProviderId;
  providerCostUsd?: number;
};

export function canRecordAiUsage() {
  try { return createServiceClient() !== null; }
  catch { return false; }
}

/** Best-effort telemetry; provider calls still return their real result if usage logging is unavailable. */
export async function recordAiUsage(event: UsageEvent) {
  try {
    const service = createServiceClient();
    if (!service) {
      console.error("AI usage could not be recorded: server-side Supabase service key is missing");
      return false;
    }
    const { error } = await service.from("ai_usage").insert({
      organization_id: event.organizationId,
      user_id: event.userId,
      operation: event.operation,
      feature: event.feature ?? "unclassified",
      model: event.model,
      input_tokens: event.inputTokens ?? 0,
      output_tokens: event.outputTokens ?? 0,
      input_tokens_available: typeof event.inputTokens === "number",
      output_tokens_available: typeof event.outputTokens === "number",
      // Do not report a false zero cost: provider price tables are versioned and
      // must be configured before this value can be calculated reliably.
      estimated_cost_usd: null,
      status: event.status,
      error_code: event.errorCode?.slice(0, 80) ?? null,
      provider: event.provider ?? null,
      provider_cost_usd: event.provider === "openrouter" ? event.providerCostUsd ?? null : null,
    });
    if (error) console.error("AI usage insert failed", { code: error.code });
    if (event.reservationId && !error) {
      const { error: finishError } = await service.rpc("finish_ai_usage_reservation", { target_reservation_id: event.reservationId });
      if (finishError) console.error("AI usage reservation could not be finalized", { code: finishError.code });
    }
    if (event.provider) {
      const errorCode = event.status === "failed" ? event.errorCode?.slice(0, 80) ?? "provider_error" : null;
      await service.from("organization_ai_providers").update({
        last_used_at: new Date().toISOString(),
        // Przeciążony model to nie zepsute połączenie. Stan „error” prosi klienta o działanie, więc tylko, gdy to pomoże.
        connection_status: errorCode && OWNER_ACTION_CODES.has(errorCode) ? "error" : "connected",
        last_error_code: errorCode,
      }).eq("organization_id", event.organizationId).eq("provider", event.provider);
      await service.from("ai_provider_audit").insert({
        organization_id: event.organizationId,
        actor_user_id: event.userId,
        provider: event.provider,
        action: errorCode ? "request_failed" : "request_succeeded",
        model: event.model.slice(0, 180),
        error_code: errorCode,
      });
    }
    return !error;
  } catch {
    console.error("AI usage insert threw an unexpected error");
    // Leave the reservation pending until its short expiry if the usage ledger
    // itself failed, so an unrecorded provider call cannot immediately free quota.
    return false;
  }
}
