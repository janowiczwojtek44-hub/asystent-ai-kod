import { redirect } from "next/navigation";
import AdminUsers from "@/app/admin/users";
import { getSystemAdminActor } from "@/lib/admin/system-admin";

export const metadata = { title: "Klienci systemu" };
export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  const actor = await getSystemAdminActor();
  if (actor.status === "unauthenticated") redirect("/?auth=login&next=/admin");
  if (actor.status !== "authorized") redirect("/");
  return <AdminUsers />;
}
