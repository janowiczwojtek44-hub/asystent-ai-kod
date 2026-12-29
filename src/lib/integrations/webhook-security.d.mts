export function verifyWebhookSignature(rawBody: Uint8Array, signatureHeader: string | null, secret: string): boolean;
export function verifyWebhookChallenge(mode: string | null, suppliedToken: string | null, expectedToken: string | undefined, challenge: string | null): boolean;
