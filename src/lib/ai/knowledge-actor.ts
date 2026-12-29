import "server-only";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";

export async function getAiKnowledgeActor() {
  const supabase = await createClient();
  if (!supabase) return { ok: false as const, status: 503, message: "Supabase nie jest skonfigurowany." };
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, status: 401, message: "Zaloguj się ponownie." };
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind === "ambiguous") return { ok: false as const, status: 409, message: "Wybierz aktywną firmę." };
  if (membership.kind === "access-restricted") return { ok: false as const, status: 403, message: "Dostęp do firmy jest wyłączony lub wygasł." };
  if (membership.kind !== "single") return { ok: false as const, status: 403, message: "Nie udało się ustalić firmy." };
  if (!(membership.membership.role === "owner" || membership.membership.role === "admin")) {
    return { ok: false as const, status: 403, message: "Bazą wiedzy zarządza właściciel lub administrator firmy." };
  }
  return { ok: true as const, supabase, user, organizationId: membership.membership.organization_id };
}
