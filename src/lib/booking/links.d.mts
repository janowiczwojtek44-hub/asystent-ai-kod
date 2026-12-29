export declare function visitToken(visitId: string, key: string): string;
export declare function shownVisitToken(visitId: string, key: string): string;
export declare function readVisitLink(token: unknown, key: string): { visitId: string; fromMessage: boolean } | null;
export declare function feedToken(organizationId: string, version: number, key: string): string;
export declare function readFeedToken(token: unknown, key: string): { organizationId: string; version: number } | null;
export declare function requestHash(address: string, day: string, organizationId: string, key: string): string;
