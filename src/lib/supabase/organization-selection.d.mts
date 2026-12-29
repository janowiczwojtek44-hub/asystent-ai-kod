export type OrganizationMembership = { organization_id: string; role: "owner" | "admin" | "member" };
export type OrganizationMembershipResolution =
  | { kind: "single"; membership: OrganizationMembership }
  | { kind: "none" | "error" }
  | { kind: "ambiguous"; memberships: OrganizationMembership[] };
export function resolveActiveOrganizationMembership(
  memberships: OrganizationMembership[] | null | undefined,
  activeOrganizationId: string | undefined,
): OrganizationMembershipResolution;
