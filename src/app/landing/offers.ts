import { cache } from "react";
import type { Offer } from "@/app/landing/compare-plans";
import { createServiceClient } from "@/lib/supabase/service";

/** Plany z panelu administratora. Gdy bazy nie widać, strona działa dalej i proponuje kontakt. Jedno pytanie do bazy na stronę, choć cena jest w dwóch miejscach. */
export const loadOffers = cache(async (): Promise<Offer[]> => {
  try {
    const service = createServiceClient();
    if (!service) return [];
    const { data } = await service.rpc("get_package_offers");
    return (Array.isArray(data) ? data : []) as Offer[];
  } catch { return []; }
});
