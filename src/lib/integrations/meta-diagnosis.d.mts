export declare const INSTAGRAM_PERMISSIONS: string[];
export type InstagramVerdict = "no_pages" | "missing_permissions" | "not_linked" | "partial_permissions" | "ok";
export declare function diagnoseInstagram(permissions: string[], pages: Array<{ name: string; instagramUsername: string | null }>): { verdict: InstagramVerdict; missingPermissions: string[]; pages: Array<{ name: string; instagram: string | null }> };
