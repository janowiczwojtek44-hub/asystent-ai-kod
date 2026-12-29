import { notFound, redirect } from "next/navigation";
import AdminCustomerProfile from "@/app/admin/customer-profile";
import { getSystemAdminActor } from "@/lib/admin/system-admin";

export const metadata = { title: "Klient systemu" };
export const dynamic = "force-dynamic";

export default async function AdminCustomerPage({ params }: { params: Promise<{ userId: string }> }) {
  const actor = await getSystemAdminActor();
  if (actor.status === "unauthenticated") redirect("/?auth=login&next=/admin");
  if (actor.status !== "authorized") redirect("/");
  const { userId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) notFound();
  return <AdminCustomerProfile userId={userId} />;
}
