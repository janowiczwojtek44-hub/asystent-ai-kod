import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { getSupabasePublicConfig } from "@/lib/supabase/config";

/** Server-only Supabase service client. Never import this from client components. */
export function createServiceClient() {
  const config = getSupabasePublicConfig();
  const serviceKey = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!config || !serviceKey || /placeholder|your[_-]?key|example/i.test(serviceKey)) return null;
  return createSupabaseClient(config.url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}
