import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { resolveActiveOrganizationMembership, type OrganizationMembership } from "@/lib/supabase/organization-selection.mjs";

export const ACTIVE_ORGANIZATION_COOKIE = "active_organization_id";

export type OrganizationMembershipResult =
  | { kind: "single"; membership: OrganizationMembership; companies: number }
  | { kind: "none" | "access-restricted" }
  | { kind: "error"; stage: "membership-query" | "access-check"; code?: string }
  | { kind: "ambiguous"; memberships: OrganizationMembership[] };

/** Resolve the active organization only when it is confirmed by the user's memberships. */
export async function getSingleOrganizationMembership(
  supabase: SupabaseClient,
  userId: string,
): Promise<OrganizationMembershipResult> {
  const { data, error } = await supabase
    .from("organization_members")
    .select("organization_id,role")
    .eq("user_id", userId);

  if (error) return { kind: "error", stage: "membership-query", code: error.code || "UNKNOWN" };
  if (!Array.isArray(data)) return { kind: "error", stage: "membership-query", code: "INVALID_RESPONSE" };
  const activeOrganizationId = (await cookies()).get(ACTIVE_ORGANIZATION_COOKIE)?.value;
  const resolved = resolveActiveOrganizationMembership(data as OrganizationMembership[], activeOrganizationId);
  if (resolved.kind === "error") return { kind: "error", stage: "membership-query", code: "INVALID_RESPONSE" };
  if (resolved.kind === "none") return { kind: "none" };
  if (resolved.kind === "ambiguous") return resolved;
  if (resolved.kind !== "single") return { kind: "error", stage: "membership-query", code: "INVALID_RESPONSE" };
  const { data: accessRows, error: accessError } = await supabase.rpc("check_organization_access", {
    target_organization_id: resolved.membership.organization_id,
  });
  if (accessError) return { kind: "error", stage: "access-check", code: accessError.code || "UNKNOWN" };
  if (!Array.isArray(accessRows) || accessRows.length !== 1 || typeof accessRows[0]?.allowed !== "boolean") {
    return { kind: "error", stage: "access-check", code: "INVALID_RESPONSE" };
  }
  if (accessRows[0]?.allowed !== true) return { kind: "access-restricted" };
  return { ...resolved, companies: data.length };
}
