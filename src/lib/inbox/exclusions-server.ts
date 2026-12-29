import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { matchesExclusion, type ExclusionRule } from "@/lib/inbox/exclusions.mjs";

/** Wyjątki firmy. Przy błędzie odczytu zwraca null: wtedy wiadomości nie importujemy, żeby nie naruszyć prywatnych rozmów. */
export async function loadExclusions(service: SupabaseClient, organizationId: string): Promise<ExclusionRule[] | null> {
  const { data, error } = await service.from("inbox_exclusions").select("kind,value").eq("organization_id", organizationId).limit(1000);
  if (error) return null;
  return (data || []) as ExclusionRule[];
}

/** Zostawia tylko wiadomości od nadawców spoza wyjątków. null: nie da się tego sprawdzić, więc nic nie zapisujemy (to nie to samo co „nie ma nic nowego”). */
export async function withoutExcluded<T>(service: SupabaseClient, organizationId: string, items: T[], senderOf: (item: T) => string): Promise<T[] | null> {
  if (!items.length) return items;
  const rules = await loadExclusions(service, organizationId);
  if (rules === null) return null;
  return rules.length ? items.filter(item => !matchesExclusion(senderOf(item), rules)) : items;
}
