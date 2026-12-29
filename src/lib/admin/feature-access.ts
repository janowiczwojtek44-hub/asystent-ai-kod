import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";

/** True when the user is a system administrator (the app owner has every feature, as in the navigation). */
export async function isSystemAdministrator(userId: string, service: SupabaseClient | null = createServiceClient()) {
  if (!service || !userId) return false;
  const { data, error } = await service.rpc("is_system_admin", { target_user_id: userId });
  return !error && data === true;
}

/** Wystarczy jedna z podanych funkcji: to samo konto bywa potrzebne w kilku planach. */
export async function hasCustomerFeatureAccess(client: SupabaseClient, userId: string, organizationId: string, feature: string | readonly string[]) {
  const answers = await Promise.all([feature].flat().map(key => client.rpc("system_admin_feature_access", {
    actor_user_id: userId,
    target_organization_id: organizationId,
    target_user_id: userId,
    feature: key,
  })));
  if (answers.some(({ data, error }) => !error && data === true)) return true;
  return isSystemAdministrator(userId);
}

/** Czy serwer odbiera wiadomości firmy: Skrzynka w planie albo 30 dni po końcu próby lub planu (wtedy bez AI). Brak odpowiedzi z bazy to „jeszcze nie wiadomo”, więc w tym takcie nie odbieramy. */
export async function collectsInbox(service: SupabaseClient, organizationId: string) {
  return (await service.rpc("collects_inbox", { target_organization_id: organizationId })).data === true;
}

/** Facebook i Instagram: wiadomości do Skrzynki albo publikowanie postów. */
export const META_FEATURES = ["gmail", "social_publish"] as const;
/** Skrzynka e-mail: czytanie wiadomości albo same potwierdzenia i przypomnienia z Kalendarza. */
export const MAILBOX_FEATURES = ["gmail", "google_calendar"] as const;
