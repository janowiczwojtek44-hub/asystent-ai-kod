export type RedactionMap = Record<string, string>;
export function senderDisplayName(sender: string | null | undefined): string;
export function redactPersonalData(text: string | null | undefined, options?: { names?: string[] }): { text: string; map: RedactionMap };
export function restorePersonalData(text: string | null | undefined, map: RedactionMap): string;
