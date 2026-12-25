import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { hasSameOrigin } from "@/lib/http";
import { normalizeWebsiteUrl } from "@/lib/company/website-url.mjs";
import { normalizeReviewUrl } from "@/lib/company/review-link.mjs";

const schema = z.object({
  business_name: z.string().trim().min(1).max(120),
  industry: z.string().max(120).default(""),
  description: z.string().max(2000).default(""),
  offerings: z.string().max(4000).default(""),
  prices: z.string().max(2000).default(""),
  additional_info: z.string().max(2000).optional().default(""),
  address: z.string().max(500).default(""),
  phone: z.string().max(80).optional().default(""),
  business_email: z.union([z.string().email().max(254), z.literal("")]).optional().default(""),
  contact_details: z.string().max(2000).default(""),
  booking_info: z.string().max(2000).default(""),
  faqs: z.string().max(4000).default(""),
  customer_service_rules: z.string().max(2000).default(""),
  communication_style: z.string().max(2000).default(""),
  website_url: z.string().trim().max(500).transform((value, ctx) => {
    try { return normalizeWebsiteUrl(value); }
    catch { ctx.addIssue({ code: "custom", message: "Podaj prawidłowy adres strony internetowej." }); return z.NEVER; }
  }).default(""),
  social_links: z.string().max(2000).default(""),
  // Zły link do opinii nie blokuje zapisu reszty profilu: zapisujemy profil, a link zostaje poprzedni.
  google_review_url: z.string().max(4000).transform((value): { url: string } | { problem: "review-invalid" | "review-long" } => {
    try { return { url: normalizeReviewUrl(value) }; }
    catch (cause) { return { problem: cause instanceof Error && /za długi/.test(cause.message) ? "review-long" : "review-invalid" }; }
  }).optional(),
  opening_hours: z.string().max(2000).optional().default(""),
});
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const dayNames = ["Poniedziałek", "Wtorek", "Środa", "Czwartek", "Piątek", "Sobota", "Niedziela"];

function redirectTo(request: NextRequest, save: string) {
  return NextResponse.redirect(new URL(`/company?save=${save}`, request.url), 303);
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const supabase = await createClient();
  if (!supabase) return NextResponse.redirect(new URL("/?setup=supabase", request.url), 303);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url), 303);

  const form = await request.formData();
  const hasStructuredHours = form.has("opens_at_1");
  const values = Object.fromEntries(
    [...form.entries()]
      .filter(([key]) => !/^(open|opens_at|closes_at)_\d+$/.test(key))
      .map(([key, value]) => [key, String(value)]),
  );
  const parsed = schema.safeParse(values);
  if (!parsed.success) return redirectTo(request, "invalid");

  const hours = hasStructuredHours ? Array.from({ length: 7 }, (_, index) => {
    const weekday = index + 1;
    const is_open = form.get(`open_${weekday}`) === "on";
    return {
      weekday,
      is_open,
      opens_at: String(form.get(`opens_at_${weekday}`) || "09:00"),
      closes_at: String(form.get(`closes_at_${weekday}`) || "17:00"),
    };
  }) : [];

  if (hours.some(day => !time.safeParse(day.opens_at).success || !time.safeParse(day.closes_at).success || (day.is_open && day.opens_at >= day.closes_at))) {
    return redirectTo(request, "invalid-hours");
  }

  const opening_hours = hasStructuredHours
    ? hours.filter(day => day.is_open).map(day => `${dayNames[day.weekday - 1]} ${day.opens_at}–${day.closes_at}`).join("; ")
    : parsed.data.opening_hours;
  // Link do opinii zapisujemy osobno: funkcja zapisu profilu w bazie zna tylko starsze pola.
  const { google_review_url: review, ...profileFields } = parsed.data;
  const profile = { ...profileFields, opening_hours };

  const membershipResult = await getSingleOrganizationMembership(supabase, user.id);
  if (membershipResult.kind === "ambiguous") return NextResponse.redirect(new URL("/?access=organization-required", request.url), 303);
  if (membershipResult.kind !== "single") return redirectTo(request, "error");
  const { data: membership, error: membershipError } = await supabase.from("organization_members")
    .select("role")
    .eq("organization_id", membershipResult.membership.organization_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membershipError || !membership || !["owner", "admin"].includes(membership.role)) return redirectTo(request, "forbidden");
  const organizationId = membershipResult.membership.organization_id;
  /** Kod wyniku po zapisie profilu: link do opinii zapisany, odrzucony (zostaje poprzedni) albo błąd zapisu. */
  const saveReviewUrl = async (success: string) => {
    // Formularz bez tego pola (np. starsza wersja strony) nie rusza zapisanego linku.
    if (!review) return success;
    if ("problem" in review) return review.problem;
    const { data, error } = await supabase.from("business_profiles").update({ google_review_url: review.url || null })
      .eq("organization_id", organizationId).select("organization_id");
    if (error) console.error("Review link save failed", { code: error.code });
    return !error && data?.length ? success : "review-error";
  };

  if (hasStructuredHours) {
    const { error: rpcError } = await supabase.rpc("complete_company_onboarding", {
      target_organization_id: membershipResult.membership.organization_id,
      profile_data: profile,
      hours_data: hours,
    });
    if (!rpcError) return redirectTo(request, await saveReviewUrl("ok"));
    if (rpcError.code !== "PGRST202" && rpcError.code !== "42883") {
      console.error("Company profile save failed", { code: rpcError.code });
      return redirectTo(request, "error");
    }
  }

  // Compatibility path for the older schema, which has the
  // original business_profiles fields but not migration 0003's RPC/columns.
  if (profile.additional_info || profile.phone || profile.business_email) {
    return redirectTo(request, "migration-required");
  }

  const { error: updateError, data } = await supabase
    .from("business_profiles")
    .update({
      business_name: profile.business_name,
      industry: profile.industry,
      description: profile.description,
      offerings: profile.offerings,
      prices: profile.prices,
      opening_hours: profile.opening_hours,
      address: profile.address,
      contact_details: profile.contact_details,
      booking_info: profile.booking_info,
      faqs: profile.faqs,
      customer_service_rules: profile.customer_service_rules,
      communication_style: profile.communication_style,
      website_url: profile.website_url,
      social_links: profile.social_links,
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", membershipResult.membership.organization_id)
    .select("organization_id")
    .maybeSingle();

  if (updateError) {
    console.error("Legacy company profile save failed", { code: updateError.code });
    return redirectTo(request, "error");
  }
  if (!data) return redirectTo(request, "forbidden");
  return redirectTo(request, await saveReviewUrl("legacy"));
}
