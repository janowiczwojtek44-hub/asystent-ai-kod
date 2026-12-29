import { redirect } from "next/navigation";
import AppShell from "@/app/app-shell";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import { loadReview } from "@/lib/inbox/review-server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getWorkspaceContext } from "@/lib/supabase/workspace";
import WaitingRoom from "./waiting-room";

export const metadata = { title: "Kto czeka na odpowiedź" };
export const dynamic = "force-dynamic";

/** Ilu klientów z ostatnich 30 dni dalej czeka i gotowe odpowiedzi do nich. */
export default async function WaitingPage() {
  const context = await getWorkspaceContext();
  if (context.status === "ambiguous") return <OrganizationSelectionRequired />;
  if (context.status === "incomplete") return redirect("/onboarding");
  if (context.status !== "ready") return redirect("/");
  // Odpisuje właściciel albo administrator. Pozostali mają zwykłą Skrzynkę do czytania.
  if (!["owner", "admin"].includes(context.role)) return redirect("/inbox");
  const supabase = await createClient(), service = createServiceClient();
  const initial = supabase && service ? await loadReview(supabase, service, context.organizationId).catch(() => null) : null;
  return <AppShell {...context} activePath="/inbox"><div className="content module-page"><WaitingRoom initial={initial} /></div></AppShell>;
}
