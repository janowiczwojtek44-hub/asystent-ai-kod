import AdminOrganizations from "@/app/admin/organizations";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { redirect } from "next/navigation";
import { metaAppRolesUrl } from "@/lib/integrations/meta-access.mjs";

export const metadata = { title: "Panel administratora" };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const actor = await getSystemAdminActor();
  if (actor.status === "unauthenticated") redirect("/?auth=login&next=/admin");
  if (actor.status !== "authorized") redirect("/");
  return <AdminOrganizations metaRolesUrl={metaAppRolesUrl(process.env.META_APP_ID)} />;
}
