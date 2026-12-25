import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";

/** Zalogowana osoba. Pytają o nią powłoka, strona i uprawnienia, a zapytanie idzie raz na wyświetlenie strony. */
export const getSession = cache(async () => {
  const supabase = await createClient();
  if (!supabase) return { supabase: null, user: null };
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
});

/** Tryb konserwacji: aplikacja czeka dla wszystkich poza administratorem systemu. */
export const isPaused = cache(async () => {
  const { supabase, user } = await getSession();
  if (!supabase || !user) return false;
  const { data } = await supabase.rpc("maintenance_access_state"), state = Array.isArray(data) ? data[0] : null;
  return state?.maintenance_enabled === true && state.is_system_admin !== true;
});

/** Aktywna firma zalogowanej osoby, także raz na wyświetlenie strony. */
export const getSessionMembership = cache(async () => {
  const { supabase, user } = await getSession();
  return supabase && user ? getSingleOrganizationMembership(supabase, user.id) : null;
});
