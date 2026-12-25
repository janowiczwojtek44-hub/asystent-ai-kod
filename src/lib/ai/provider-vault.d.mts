export function isAiProviderKeyringReady(env?: NodeJS.ProcessEnv): boolean;
export function encryptAiProviderKey(plaintext: string, context: string, env?: NodeJS.ProcessEnv): string;
export function decryptAiProviderKey(envelope: string, context: string, env?: NodeJS.ProcessEnv): string;
export function getActiveAiProviderKeyId(env?: NodeJS.ProcessEnv): string;
