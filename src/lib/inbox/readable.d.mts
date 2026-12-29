export function readableText(value: unknown, max?: number): string;
export function readableMessage(value: unknown): { text: string; quoted: string };
export function shortLink(href: string, max?: number): string;
export function messageParts(text: string | null | undefined): Array<{ text: string; href?: string }>;
export function messageSnippet(value: string | null | undefined, max?: number): string;
export function messagePreview(text: string | null | undefined, options?: { chars?: number; lines?: number }): string;
