import "server-only";
import { getSession } from "@/lib/supabase/session";
import { createServiceClient } from "@/lib/supabase/service";

export async function getSystemAdminActor() {
  const { supabase, user } = await getSession();
  if (!supabase) return { status: "setup" as const };
  if (!user) return { status: "unauthenticated" as const };
  const service = createServiceClient();
  if (!service) return { status: "service_unavailable" as const };
  const { data, error } = await service.rpc("is_system_admin", { target_user_id: user.id });
  if (error) return { status: "authorization_unavailable" as const };
  if (data !== true) return { status: "forbidden" as const };
  return { status: "authorized" as const, user, service };
}
