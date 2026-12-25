export declare function visitToken(visitId: string, key: string): string;
export declare function readVisitToken(token: unknown, key: string): string | null;
export declare function feedToken(organizationId: string, version: number, key: string): string;
export declare function readFeedToken(token: unknown, key: string): { organizationId: string; version: number } | null;
export declare function requestHash(address: string, day: string, organizationId: string, key: string): string;
