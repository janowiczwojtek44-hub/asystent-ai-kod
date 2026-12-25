export function resolveActiveOrganizationMembership(memberships, activeOrganizationId) {
  if (!Array.isArray(memberships)) return { kind: "error" };
  if (memberships.length === 0) return { kind: "none" };
  if (memberships.length === 1) return { kind: "single", membership: memberships[0] };
  const selected = memberships.find(item => item.organization_id === activeOrganizationId);
  return selected
    ? { kind: "single", membership: selected }
    : { kind: "ambiguous", memberships };
}
