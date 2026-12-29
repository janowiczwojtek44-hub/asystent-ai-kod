import { redirect } from "next/navigation";
import AppShell from "@/app/app-shell";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import HelpContent from "@/app/pomoc/help-content";
import { getWorkspaceContext } from "@/lib/supabase/workspace";
import { googleReconnectsWeekly } from "@/lib/integrations/gmail-access.mjs";

export const metadata = { title: "Pomoc" };

export default async function HelpPage() {
  const context = await getWorkspaceContext();
  if (context.status === "ambiguous") return <OrganizationSelectionRequired />;
  if (context.status === "incomplete") return redirect("/onboarding");
  if (context.status !== "ready") return redirect("/");
  return <AppShell {...context} activePath="/pomoc"><HelpContent weeklyGoogle={googleReconnectsWeekly(process.env)} /></AppShell>;
}
