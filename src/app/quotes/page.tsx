import { redirect } from "next/navigation";
import AppShell from "@/app/app-shell";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import { getWorkspaceContext } from "@/lib/supabase/workspace";
import { createClient } from "@/lib/supabase/server";
import type { QuoteListItem } from "@/app/quotes/quotes-workspace";
import PricingEditor from "@/app/quotes/pricing/pricing-editor";
import { loadAcceptance } from "@/lib/quotes/acceptance-server";
import { loadPricing } from "@/lib/quotes/server";

export const metadata = { title: "Cennik" };
export const dynamic = "force-dynamic";

const WAITING = ["do_zatwierdzenia", "wymaga_recznej_wyceny"];

export default async function QuotesPage({ searchParams }: { searchParams: Promise<{ zakladka?: string; oferta?: string }> }) {
  const context = await getWorkspaceContext();
  if (context.status === "ambiguous") return <OrganizationSelectionRequired />;
  if (context.status === "incomplete") return redirect("/onboarding");
  if (context.status !== "ready") return redirect("/");
  const supabase = (await createClient())!;
  const [{ data: quotes }, pricing] = await Promise.all([
    supabase.from("quotes").select("id,number,status,service_name,customer_name,channel,gross_gr,range_min_gross_gr,created_at,sent_at,responded_at,customer_message,manual_price")
      .eq("organization_id", context.organizationId).order("created_at", { ascending: false }).limit(300),
    loadPricing(supabase, context.organizationId, { activeOnly: false }),
  ]);
  const { zakladka, oferta } = await searchParams, openQuote = /^[0-9a-f-]{36}$/i.test(oferta || "") ? oferta! : "";
  const waiting = (quotes || []).some(quote => WAITING.includes(quote.status)), canManage = ["owner", "admin"].includes(context.role);
  const acceptance = canManage && pricing.rows.length ? await loadAcceptance(supabase, context.organizationId, pricing.rows) : null;
  return <AppShell {...context} activePath="/quotes"><div className="content module-page">
    <PricingEditor initialRows={pricing.rows as Array<Record<string, unknown>>} initialSettings={pricing.settings} canManage={canManage} acceptance={acceptance}
      quotes={(quotes || []) as QuoteListItem[]} services={pricing.services.filter(service => pricing.rows.find(row => row.id === service.id)?.active !== false)} openQuote={openQuote} start={openQuote || zakladka === "oferty" || (waiting && !zakladka) ? "offers" : "services"} />
  </div></AppShell>;
}
