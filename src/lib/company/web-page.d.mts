export function isFetchableUrl(value: unknown): boolean;
export function extractEmails(html: string, siteHost?: string): string[];
export function fetchPublic(url: string, init?: RequestInit, fetchImpl?: typeof fetch): Promise<{ url: string; response: Response } | null>;
export function readBytes(response: Response, max: number): Promise<Uint8Array>;
export function fetchPage(url: string, fetchImpl?: typeof fetch, timeoutMs?: number): Promise<{ url: string; html: string } | null>;
