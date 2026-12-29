export type ProviderId = "openai" | "anthropic" | "gemini" | "mistral" | "deepseek" | "xai" | "openrouter";
export type AiTask = "post_generation" | "ad_copy" | "message_reply" | "comment_analysis";
export type CapabilityStatus = "verified" | "unsupported" | "unknown";
export type ProviderModel = {
  id: string;
  availability: "listed_for_key";
  /** True when the provider marks the model as free of charge (OpenRouter ":free" / free router). */
  free?: boolean;
  capabilities: {
    text: CapabilityStatus;
    image: CapabilityStatus;
    json: CapabilityStatus;
    jsonSchema: CapabilityStatus;
    streaming: CapabilityStatus;
    toolCalling: CapabilityStatus;
  };
};
export class ProviderAdapterError extends Error { code: string; status: number; retryable: boolean; costUsd?: number; }
export function getProviderIds(): ProviderId[];
export function supportsTask(model: ProviderModel, task: AiTask): boolean;
export function createProviderAdapter(provider: ProviderId, fetchImpl?: typeof fetch): {
  id: ProviderId;
  listModels(apiKey: string, options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<ProviderModel[]>;
  verifyKey(apiKey: string, options?: { timeoutMs?: number }): Promise<boolean>;
  complete(options: { apiKey: string; model: string; instructions: string; input: string; images?: AiImage[]; maxOutputTokens: number; jsonSchema?: Record<string, unknown>; signal?: AbortSignal; timeoutMs?: number }): Promise<{
    output: Array<{ type: string; content: Array<{ type: string; text: string }> }>;
    usage?: { input_tokens?: number; output_tokens?: number; provider_cost_usd?: number };
    finish_reason: string | null;
    provider: ProviderId;
    model: string;
  }>;
};
export function providerErrorCode(status: number, payload: unknown): string;
export function isTemplateJson(text: string): boolean;
export type AiImage = { mimeType: string; data: string };
export const MAX_IMAGE_BASE64: number;
export function isAllowedImage(image: unknown): image is AiImage;
