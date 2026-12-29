export type Origin = "instagram" | "facebook" | "whatsapp" | "email" | "google" | "plakat" | "powrot" | "asystent";
export const ORIGINS: Origin[];
export function channelOrigin(channel: string): Origin | "";
export function withOrigin(url: string, origin: string): string;
export function originOf(page?: { search?: string; referrer?: string; agent?: string }): Origin | null;
