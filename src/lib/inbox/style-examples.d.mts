export type EditedReply = { sender: string | null; ai_draft: string | null; reply_draft: string | null };
export type StyleExample = { ai: string; owner: string };
export function styleExamples(rows: EditedReply[], options?: { keep?: string[] }): StyleExample[];
export function styleRule(examples: StyleExample[]): string;
export function copiesMask(reply: string): boolean;
export function dropNameMask(reply: string): string;
