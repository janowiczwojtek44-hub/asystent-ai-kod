import { redirect } from "next/navigation";
import AppShell from "@/app/app-shell";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import SocialWorkspace from "@/app/social/social-workspace";
import { getWorkspaceContext } from "@/lib/supabase/workspace";
import { createClient } from "@/lib/supabase/server";
import type { ChannelInfo } from "@/app/inbox/inbox-workspace";
import { postTopics } from "@/lib/knowledge/gaps-server";

export const metadata = { title: "Social media" };

/** Tematy to dodatek: bez nich zakładka ma działać tak samo. */
const postTopicsOrNone = (...args: Parameters<typeof postTopics>) => postTopics(...args).catch(() => []);

export default async function SocialPage() {
  const context = await getWorkspaceContext();
  if (context.status === "ambiguous") return <OrganizationSelectionRequired />;
  if (context.status === "incomplete") return redirect("/onboarding");
  if (context.status !== "ready") return redirect("/");

  const supabase = await createClient();
  const [{ data: meta }, { data: pages }, { data: profile }, questions] = await Promise.all([
    supabase!.from("organization_integrations").select("connection_status").eq("organization_id", context.organizationId).eq("provider", "meta").maybeSingle(),
    supabase!.from("organization_meta_pages").select("page_name,instagram_account_id,instagram_username").eq("organization_id", context.organizationId).eq("is_available", true),
    supabase!.from("business_profiles").select("business_name, industry, description, offerings, prices, communication_style, website_url").eq("organization_id", context.organizationId).maybeSingle(),
    postTopicsOrNone(supabase!, context.organizationId),
  ]);
  const company = {
    businessName: profile?.business_name || context.businessName, industry: profile?.industry || "", description: profile?.description || "",
    offerings: profile?.offerings || "", prices: profile?.prices || "", communicationStyle: profile?.communication_style || "", website: profile?.website_url || "",
  };
  const metaReady = meta?.connection_status === "connected" && Boolean(pages?.length);
  const instagram = (pages || []).find(page => page.instagram_account_id);
  const commentChannels: ChannelInfo[] = [
    { id: "facebook_comments", connected: metaReady, account: pages?.[0]?.page_name, hint: "Połącz stronę na Facebooku, aby odpowiadać na komentarze pod postami." },
    { id: "instagram_comments", connected: metaReady && Boolean(instagram), account: instagram ? `@${instagram.instagram_username}` : undefined, hint: "Połącz konto Instagram Professional, aby odpowiadać na komentarze." },
  ];
  return <AppShell userEmail={context.userEmail} businessName={context.businessName} industry={context.industry} activePath="/social" role={context.role}>
    <div className="content content-page social-page">
      <h1 className="sr-only">Social media</h1>
      <SocialWorkspace organizationId={context.organizationId} role={context.role} commentChannels={commentChannels} company={company} questions={questions} />
    </div>
  </AppShell>;
}
