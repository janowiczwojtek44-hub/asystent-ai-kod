import AdminOrganizations from "@/app/admin/organizations";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { redirect } from "next/navigation";
import type { TradeEffect } from "@/lib/booking/deposit-effect.mjs";
import { metaAppRolesUrl } from "@/lib/integrations/meta-access.mjs";

export const metadata = { title: "Panel administratora" };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const actor = await getSystemAdminActor();
  if (actor.status === "unauthenticated") redirect("/?auth=login&next=/admin");
  if (actor.status !== "authorized") redirect("/");
  const { data, error } = await actor.service.rpc("get_system_admin_deposit_effect", { actor_user_id: actor.user.id });
  if (error) console.error("Deposit effect unavailable", { code: error.code || "network" });
  return <AdminOrganizations metaRolesUrl={metaAppRolesUrl(process.env.META_APP_ID)} depositEffect={error ? null : (data || []) as TradeEffect[]} />;
}
