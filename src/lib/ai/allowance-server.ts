import "server-only";
import { cache } from "react";
import { getSession } from "@/lib/supabase/session";
import type { AllowanceView } from "@/lib/ai/allowance-view.mjs";

/** Limit AI firmy dla ekranu, raz na wyświetlenie strony. null: baza nie odpowiedziała, więc niczego nie ogłaszamy. */
export const loadAllowance = cache(async (organizationId: string): Promise<AllowanceView | null> => {
  const { supabase } = await getSession();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("get_ai_allowance", { target_organization_id: organizationId });
  if (error) console.error("AI allowance read failed", { code: error.code });
  return error ? null : data as AllowanceView | null;
});
