export function normalizeReviewUrl(value: unknown): string;
export function reviewRequestText(input: { businessName?: string | null; url: string }): string;
export function withReviewRequest(draft: string | null | undefined, input: { businessName?: string | null; url: string }): string;
