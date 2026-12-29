export const LATE_DAYS: number;
export const REPLY_TOKENS: number;
export function replyInstructions(options: { tone?: string | null; publicComment?: boolean; conversation?: boolean; quote?: boolean; calendar?: "visits" | "stays" | null; waited?: number; examples?: Array<{ ai: string; owner: string }> }): string;
export function replySchema(options?: { quote?: boolean }): Record<string, unknown>;
