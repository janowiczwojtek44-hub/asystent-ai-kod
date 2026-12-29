export const PLATFORM_MODELS: readonly string[];
export const PLATFORM_MAX_PRICE: Readonly<{ prompt: number; completion: number }>;
export const UNKNOWN_COST_USD: number;
export const PAID_PROVIDERS: Readonly<Record<"openai" | "gemini" | "anthropic", { label: string; preferred: RegExp[] }>>;
export const PAID_PROVIDER_IDS: readonly ("openai" | "gemini" | "anthropic")[];
export const RETIRED_PROVIDER_IDS: readonly ("mistral" | "deepseek" | "xai")[];
export function pickPaidModel(provider: string, modelIds: string[]): string | null;
export const TRIAGE_BATCH_SIZE: number;
export function nextQuotaReset(now?: Date): string;
