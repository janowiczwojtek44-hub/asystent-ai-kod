export type HoursDay = { weekday: number; is_open: boolean; opens_at: string; closes_at: string };
export type SiteSuggestions = {
  business_name?: string; industry?: string; description?: string; offerings?: string; prices?: string; address?: string;
  phone?: string; business_email?: string; social_links?: string; booking_info?: string; faqs?: string; hours?: HoursDay[];
};
export function parseJsonLd(html: string): Record<string, unknown>[];
export function pickBusiness(nodes: Record<string, unknown>[]): Record<string, unknown> | null;
export function formatAddress(address: unknown): string;
export function parseOpeningHours(node: unknown): HoursDay[] | null;
export function metaContent(html: string, key: string): string;
export function socialLinks(html: string): string[];
export function phoneFromLinks(html: string): string;
export function infoLinks(html: string, baseUrl: string): string[];
export function pageText(html: string, limit?: number): string;
export function extractBasics(pages: { url: string; html: string }[], websiteUrl?: string): SiteSuggestions;
