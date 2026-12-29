import { redirect } from "next/navigation";
import AppShell from "@/app/app-shell";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import { getWorkspaceContext } from "@/lib/supabase/workspace";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import StyleWorkspace from "@/app/style/style-workspace";
import DataError from "@/app/data-error";

export const metadata = { title: "Styl i wiedza AI" };

export default async function StylePage({ searchParams }: { searchParams: Promise<{ save?: string }> }) {
  const context = await getWorkspaceContext();
  if (context.status === "ambiguous") return <OrganizationSelectionRequired />;
  if (context.status === "incomplete") return redirect("/onboarding");
  if (context.status !== "ready") return redirect("/");

  const supabase = await createClient();
  if (!supabase) return redirect("/");
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return redirect("/");
  const membershipResult = await getSingleOrganizationMembership(supabase, user.id);
  if (membershipResult.kind !== "single") return redirect("/");
  const { data: membership } = await supabase.from("organization_members")
    .select("role")
    .eq("organization_id", membershipResult.membership.organization_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!membership || !["owner", "admin"].includes(membership.role)) return redirect("/?access=denied");

  const [{ data: profile, error }, edited] = await Promise.all([
    supabase.from("business_profiles").select("communication_style").eq("organization_id", context.organizationId).maybeSingle(),
    supabase.from("inbox_cases").select("id,ai_draft,reply_draft", { count: "exact" }).eq("organization_id", context.organizationId).eq("reply_edited", true).order("updated_at", { ascending: false }).limit(3),
  ]);
  if (error) return <DataError message="Nie udało się wczytać stylu komunikacji. Spróbuj ponownie za chwilę." />;
  if (!profile) return redirect("/company");
  const { save } = await searchParams;

  return <AppShell {...context} activePath="/style">
    <div className="content module-page"><h1 className="sr-only">Styl i wiedza AI</h1><div className="ws">
      {save === "ok" && <div className="form-message success" role="status">Styl zapisany. Asystent pisze już w ten sposób.</div>}
      {save === "invalid" && <div className="form-message error" role="alert">Opis stylu może mieć maksymalnie 2000 znaków.</div>}
      {save === "error" && <div className="form-message error" role="alert">Nie udało się zapisać stylu. Spróbuj ponownie za chwilę.</div>}
      <StyleWorkspace initialStyle={profile.communication_style || ""} edits={{ count: edited.count || 0, latest: (edited.data || []).map(row => ({ id: row.id, ai: row.ai_draft || "", sent: row.reply_draft || "" })) }} />
    </div></div>
  </AppShell>;
}
