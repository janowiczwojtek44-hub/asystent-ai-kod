export const LEAKED_PASSWORD: string;
export function isLeakedPassword(password: string, fetchImpl?: typeof fetch): Promise<boolean>;
