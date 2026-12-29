import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { hasSameOrigin } from "@/lib/http";
import { canRecordAiUsage, recordAiUsage, type UsageEvent } from "@/lib/ai/usage";
import { createAiTaskResponse, getOrganizationAiProvider, providerErrorMessage, reservedModel, taskText } from "@/lib/ai/provider";
import { reservationCode } from "@/lib/ai/budget.mjs";
import { isAllowedImage } from "@/lib/ai/provider-adapters.mjs";
import { PHOTO_DESCRIPTION_RULES, PHOTOS_AT_ONCE, photoSchema, readPhotoDescriptions } from "@/lib/content/photo-descriptions.mjs";
import { recordSafeApplicationError } from "@/lib/observability/error-log";
import { firstIssue } from "@/lib/validation";

const ROUTE = "/api/social/media/describe";
const requestSchema = z.object({
  photos: z.array(z.object({ id: z.uuid(), /** Mała kopia zrobiona w przeglądarce, bez danych zapisanych w pliku. */ image: z.object({ mimeType: z.string(), data: z.string().max(1_400_000) }).refine(isAllowedImage, "Nie udało się odczytać zdjęcia.") }))
    .min(1).max(PHOTOS_AT_ONCE).refine(list => new Set(list.map(photo => photo.id)).size === list.length, "To samo zdjęcie jest na liście dwa razy."),
});
const clean = (value: unknown, limit: number) => typeof value === "string" ? value.trim().slice(0, limit) : "";
const fail = (error: string, status: number, code = "") => NextResponse.json({ error, ...(code ? { code } : {}) }, { status });

/** AI ogląda zdjęcia z galerii i wpisuje im opisy. Opisu, który ktoś już wpisał, nie zmieniamy. */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstIssue(parsed.error, "Nie udało się odczytać zdjęć."), 400);
  const supabase = await createClient();
  if (!supabase) return fail("Supabase nie jest skonfigurowany.", 503);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail("Zaloguj się.", 401);
  if (!canRecordAiUsage()) return fail("Brakuje serwerowego klucza Supabase do bezpiecznego zapisu zużycia AI.", 503);
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind === "ambiguous") return fail("Wybierz aktywną firmę.", 409);
  if (membership.kind !== "single") return fail("Nie udało się ustalić firmy.", 403);
  const organizationId = membership.membership.organization_id;
  if (!["owner", "admin"].includes(membership.membership.role)) return fail("O opisy od AI może poprosić właściciel albo administrator firmy.", 403);

  // Tylko zdjęcia tej firmy, które nie mają jeszcze opisu: drugie kliknięcie i druga karta nic nie kosztują.
  const { data: rows, error: rowsError } = await supabase.from("social_media_assets").select("id").eq("organization_id", organizationId)
    .in("id", parsed.data.photos.map(photo => photo.id)).like("mime_type", "image/%").eq("description", "");
  if (rowsError) return fail("Nie udało się odczytać galerii. Spróbuj ponownie za chwilę.", 503);
  const open = new Set((rows || []).map(row => row.id)), photos = parsed.data.photos.filter(photo => open.has(photo.id));
  if (!photos.length) return NextResponse.json({ descriptions: {} });

  const { data: profile, error: profileError } = await supabase.from("business_profiles").select("business_name,industry,offerings").eq("organization_id", organizationId).maybeSingle();
  if (profileError) return fail("Nie udało się odczytać profilu firmy.", 503);
  // Opisy ustępują miejsca odpowiedziom do klientów, gdy budżet się kończy.
  const access = await getOrganizationAiProvider(organizationId, "post_generation", user.id, { posts: true });
  if (!access.ok) return fail(providerErrorMessage(access.code), 503, access.code);
  const { model } = access.config;
  const record = (event: Pick<UsageEvent, "status"> & Partial<UsageEvent>) => recordAiUsage({ organizationId, userId: user.id, operation: "generation", feature: "photo_description", model, ai: access.config, ...event });
  const input = JSON.stringify({ photoCount: photos.length, company: { name: clean(profile?.business_name, 120), industry: clean(profile?.industry, 120), offerings: clean(profile?.offerings, 600) } });
  const { data: reservationId, error: reservationError } = await supabase.rpc("reserve_ai_usage", {
    actor_user_id: user.id, target_organization_id: organizationId, reserved_tokens: 1000 + photos.length * 1200, target_model: reservedModel(access.config),
  });
  if (reservationError || typeof reservationId !== "string") {
    if (reservationError?.code === "42501") return fail("O opisy od AI może poprosić właściciel albo administrator firmy.", 403);
    const code = reservationError ? reservationCode(reservationError) : "ai_reservation_failed";
    if (code !== "ai_reservation_failed") return fail(providerErrorMessage(code), 429, code);
    await recordSafeApplicationError({ organizationId, category: "database", code: `reservation_${reservationError?.code || "failed"}`, route: ROUTE });
    return fail(providerErrorMessage(code), 503, code);
  }

  let descriptions: string[];
  try {
    const result = await createAiTaskResponse(organizationId, "post_generation", {
      max_output_tokens: 200 + photos.length * 150, instructions: PHOTO_DESCRIPTION_RULES, input, images: photos.map(photo => photo.image) as Parameters<typeof createAiTaskResponse>[2]["images"],
      text: { format: { type: "json_schema", name: "photo_descriptions", strict: true, schema: photoSchema(photos.length) } },
      readable: answer => Boolean(readPhotoDescriptions(answer, photos.length)),
    }, access.config, request.signal);
    if (!result.ok) { await record({ status: "failed", errorCode: result.code, reservationId }); return fail(providerErrorMessage(result.code), 503, result.code); }
    const { payload } = result, read = readPhotoDescriptions(taskText(payload), photos.length);
    const usage = { model: payload?.model || model, inputTokens: payload?.usage?.input_tokens, outputTokens: payload?.usage?.output_tokens, reservationId };
    if (!read) { await record({ ...usage, status: "failed", errorCode: "invalid_model_output" }); return fail(providerErrorMessage("provider_invalid_output"), 502, "provider_invalid_output"); }
    await record({ ...usage, status: "succeeded" });
    descriptions = read;
  } catch {
    await recordSafeApplicationError({ organizationId, category: "ai", code: "provider_request_failed", route: ROUTE });
    await record({ status: "failed", errorCode: "request_failed", reservationId });
    return fail("Nie udało się połączyć z AI. Spróbuj ponownie za chwilę.", 502);
  }

  const saved: Record<string, string> = {};
  await Promise.all(photos.map(async (photo, index) => {
    if (!descriptions[index]) return;
    // Ktoś mógł w tym czasie wpisać własny opis: warunek na pusty opis go chroni.
    const { data } = await supabase.from("social_media_assets").update({ description: descriptions[index] }).eq("organization_id", organizationId).eq("id", photo.id).eq("description", "").select("id");
    if (data?.length) saved[photo.id] = descriptions[index];
  }));
  return NextResponse.json({ descriptions: saved });
}
