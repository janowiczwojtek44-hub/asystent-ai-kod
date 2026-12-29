import { redirect } from "next/navigation";
import { getSession, getSessionMembership, isPaused } from "@/lib/supabase/session";

export async function getWorkspaceContext() {
  const { supabase, user } = await getSession();
  if (!supabase) return { status: "setup" as const };
  if (!user) return { status: "anonymous" as const };

  const [paused, membershipResult] = await Promise.all([isPaused(), getSessionMembership()]);
  if (paused) redirect("/maintenance");
  if (!membershipResult) return { status: "anonymous" as const };
  if (membershipResult.kind === "ambiguous") return { status: "ambiguous" as const };
  if (membershipResult.kind === "access-restricted") return { status: "access-restricted" as const };
  if (membershipResult.kind === "error") return { status: "membership-error" as const, stage: membershipResult.stage, code: membershipResult.code };
  if (membershipResult.kind !== "single") return { status: "membership-missing" as const };

  const { data: profile, error } = await supabase
    .from("business_profiles")
    .select("business_name, industry")
    .eq("organization_id", membershipResult.membership.organization_id)
    .maybeSingle();
  if (error) return { status: "profile-error" as const };
  if (!profile?.business_name?.trim()) return { status: "incomplete" as const };

  return {
    status: "ready" as const,
    userEmail: user.email || "",
    organizationId: membershipResult.membership.organization_id,
    role: membershipResult.membership.role,
    businessName: profile.business_name,
    industry: profile.industry || "",
  };
}
