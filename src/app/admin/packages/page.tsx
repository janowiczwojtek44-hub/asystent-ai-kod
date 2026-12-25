import { redirect } from "next/navigation";
import AdminSystemSettings from "@/app/admin/system-settings";
import { getSystemAdminActor } from "@/lib/admin/system-admin";

export const metadata = { title: "Pakiety" };
export const dynamic = "force-dynamic";

export default async function AdminPackagesPage() {
  const actor = await getSystemAdminActor();
  if (actor.status === "unauthenticated") redirect("/?auth=login&next=/admin");
  if (actor.status !== "authorized") redirect("/");
  return <AdminSystemSettings />;
}
