import "server-only";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";

export type InboxActor = { client: NonNullable<Awaited<ReturnType<typeof createClient>>>; organizationId: string; userId: string };
export type InboxActorResult = { ok: true; actor: InboxActor } | { ok: false; status: number; message: string };
export async function getInboxActor(): Promise<InboxActorResult> {
  const client = await createClient();
  if (!client) return { ok: false, status: 503, message: "Supabase nie jest skonfigurowany." };
  const { data: { user } } = await client.auth.getUser();
  if (!user) return { ok: false, status: 401, message: "Zaloguj się ponownie." };
  const membership = await getSingleOrganizationMembership(client, user.id);
  if (membership.kind === "ambiguous") return { ok: false, status: 409, message: "Wybierz aktywną firmę." };
  if (membership.kind === "access-restricted") return { ok: false, status: 403, message: "Dostęp do firmy jest wyłączony." };
  if (membership.kind !== "single") return { ok: false, status: 403, message: "Nie udało się ustalić aktywnej firmy." };
  if (!(membership.membership.role === "owner" || membership.membership.role === "admin")) return { ok: false, status: 403, message: "Skrzynką zarządza właściciel lub administrator firmy." };
  return { ok: true, actor: { client, organizationId: membership.membership.organization_id, userId: user.id } };
}
