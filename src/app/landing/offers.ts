import type { Offer } from "@/app/landing/compare-plans";
import { createServiceClient } from "@/lib/supabase/service";

/** Plany z panelu administratora. Gdy bazy nie widać, strona działa dalej i proponuje kontakt. */
export async function loadOffers(): Promise<Offer[]> {
  try {
    const service = createServiceClient();
    if (!service) return [];
    const { data } = await service.rpc("get_package_offers");
    return (Array.isArray(data) ? data : []) as Offer[];
  } catch { return []; }
}
