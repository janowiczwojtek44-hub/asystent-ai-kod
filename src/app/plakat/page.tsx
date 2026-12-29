import { redirect } from "next/navigation";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import PosterStudio from "@/app/plakat/poster-studio";
import { loadBookingConfig } from "@/lib/booking/server";
import { withOrigin } from "@/lib/booking/origin.mjs";
import { formatPhone } from "@/lib/booking/phone.mjs";
import { dayKey } from "@/lib/booking/time.mjs";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/supabase/workspace";
import "./poster.css";

export const metadata = { title: "Plakat z kodem QR" };

export default async function PosterPage() {
  const context = await getWorkspaceContext();
  if (context.status === "ambiguous") return <OrganizationSelectionRequired />;
  if (context.status === "incomplete") return redirect("/onboarding");
  if (context.status !== "ready") return redirect("/");
  const config = await loadBookingConfig((await createClient())!, context.organizationId), { settings, business } = config;
  if (!settings?.online_enabled || !config.bookingUrl) return redirect("/calendar?zakladka=rezerwacje");
  return <PosterStudio organizationId={context.organizationId} name={business.name} address={business.address} phone={business.phone ? formatPhone(business.phone) : ""} url={config.bookingUrl} codeUrl={withOrigin(config.bookingUrl, "plakat")} logo={business.logoUrl} stays={settings.mode === "stays"} day={dayKey(new Date())} />;
}
