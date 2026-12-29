export type HostReach = "public" | "private" | "missing" | "unknown";
type Resolve = (host: string) => Promise<string[]>;
export function isPublicName(host: unknown): boolean;
export function isPublicAddress(ip: unknown): boolean;
export function hostReach(host: string, options?: { resolve4?: Resolve; resolve6?: Resolve; timeoutMs?: number }): Promise<HostReach>;
