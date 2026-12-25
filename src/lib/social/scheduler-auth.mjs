import { timingSafeEqual } from "node:crypto";

export function hasValidSchedulerAuthorization(authorization, expectedSecret) {
  if (typeof expectedSecret !== "string" || Buffer.byteLength(expectedSecret, "utf8") < 32) return false;
  if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")) return false;
  const candidate = Buffer.from(authorization.slice(7), "utf8");
  const expected = Buffer.from(expectedSecret, "utf8");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}
