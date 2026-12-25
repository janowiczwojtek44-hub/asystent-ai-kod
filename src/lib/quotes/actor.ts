import "server-only";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { hasCustomerFeatureAccess } from "@/lib/admin/feature-access";

/** Owner/admin of the active organisation with the "quotes" feature in their plan. */
export async function getQuotesActor({ manage = true } = {}) {
  const supabase = await createClient();
  if (!supabase) return { ok: false as const, status: 503, message: "Supabase nie jest skonfigurowany." };
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, status: 401, message: "Zaloguj się ponownie." };
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") return { ok: false as const, status: membership.kind === "ambiguous" ? 409 : 403, message: membership.kind === "ambiguous" ? "Wybierz aktywną firmę." : "Brak dostępu do firmy." };
  const role = membership.membership.role;
  if (manage && !(role === "owner" || role === "admin")) return { ok: false as const, status: 403, message: "Wycenami zarządza właściciel lub administrator firmy." };
  const organizationId = membership.membership.organization_id;
  if (!await hasCustomerFeatureAccess(supabase, user.id, organizationId, "quotes")) return { ok: false as const, status: 403, message: "Wyceny nie są w Twoim planie." };
  return { ok: true as const, supabase, user, organizationId, role };
}
