import { redirect } from "next/navigation";
import AppShell from "@/app/app-shell";
import ClientsWorkspace from "@/app/clients/clients-workspace";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import { countClients, searchClients } from "@/lib/booking/clients";
import { loadBookingConfig } from "@/lib/booking/server";
import { getWorkspaceContext } from "@/lib/supabase/workspace";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Klienci" };
type Search = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function ClientsPage({ searchParams }: Search) {
  const context = await getWorkspaceContext();
  if (context.status === "ambiguous") return <OrganizationSelectionRequired />;
  if (context.status === "incomplete") return redirect("/onboarding");
  if (context.status !== "ready") return redirect("/");
  const asked = (await searchParams).klient, openId = typeof asked === "string" && /^[0-9a-f-]{36}$/i.test(asked) ? asked : "", supabase = (await createClient())!;
  const [config, first, counts] = await Promise.all([loadBookingConfig(supabase, context.organizationId), searchClients(supabase, context.organizationId), countClients(supabase, context.organizationId)]);
  return <AppShell {...context} activePath="/clients">
    <div className="content module-page cal-page">
      <ClientsWorkspace config={config} first={first} counts={counts} nowIso={new Date().toISOString()} canManage={["owner", "admin"].includes(context.role || "")} openId={openId} />
    </div>
  </AppShell>;
}
