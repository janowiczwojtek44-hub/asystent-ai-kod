export const PREFILL_KEY: string;
export type KnowledgePrefill = { title: string; content: string; appliesTo: string[]; appliesWhen: string };
export function knowledgeTemplate(input?: { topic?: string; reason?: string; channel?: string }): KnowledgePrefill;
export function cleanTemplateContent(content: string): string;
