export type ExclusionKind = "email" | "domain" | "phone" | "contact" | "messenger";
export type ExclusionRule = { kind: ExclusionKind | string; value: string };
export declare const EXCLUSION_KINDS: ExclusionKind[];
export declare function emailOf(sender: unknown): string;
export declare function digitsOf(value: unknown): string;
export declare function normalizeExclusion(kind: string, rawValue: unknown): string | null;
export declare function guessExclusionKind(rawValue: unknown): ExclusionKind;
export declare function matchesExclusion(sender: unknown, rules: ExclusionRule[]): boolean;
