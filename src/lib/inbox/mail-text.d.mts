export function decodeEntities(text: unknown): string;
export function cleanText(value: unknown, max: number): string;
export function mailDate(value: unknown, now?: number): string | null;
export function htmlToText(html: unknown, options?: { hidden?: string[]; max?: number }): string;
