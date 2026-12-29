export type Fact = { nr: number; label: string; text: string };
export type DraftSources = { used?: string[]; unsure?: string[]; /** Kwoty, które zaproponował klient. */ asked?: string[] } | null;
export function numberFacts(input: { company?: Record<string, unknown> | null; calendar?: object | null; knowledge?: string[] }): { facts: Fact[]; numbers: Record<string, number>; knowledge: string[] };
export function sourcesOf(claimed: unknown, facts: Fact[], reply: string): string[];
export function priceTexts(input: { company?: Record<string, unknown> | null; calendar?: object | null; priceList?: object | null; knowledge?: string[] }): string[];
export function unknownAmounts(text: string, known: string[]): string[];
export function leaksNumbers(reply: string): boolean;
export function sourceNotes(stored: DraftSources | undefined, draft: string): { known: string; check: string; asked: string };
