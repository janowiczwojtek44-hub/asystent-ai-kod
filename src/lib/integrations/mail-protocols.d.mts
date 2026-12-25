export class MailProtocolError extends Error { constructor(code: string, message: string, outcome?: "permanent" | "unknown" | "retryable"); code: string; outcome: "permanent" | "unknown" | "retryable"; status: number; }
export type MailPreset = { label: string; imapHost: string; imapPort: number; smtpHost: string; smtpPort: number };
export const MAIL_PRESETS: Readonly<Record<"gmail" | "yahoo" | "wp" | "onet" | "interia" | "o2" | "icloud" | "zoho" | "gmx" | "custom", MailPreset>>;
export function validateMailHost(host: string, port: number): boolean;
/** `connect` podmienia połączenie w testach. */
type MailAccess = { host: string; port?: number; user: string; password: string; timeoutMs?: number; connect?: (host: string, port: number, timeoutMs: number) => Promise<unknown> };
export type ImapEntry = { uid: number; id: string; gmailId: string };
export function verifyImapLogin(config: MailAccess): Promise<boolean>;
export function verifySmtpLogin(config: MailAccess): Promise<boolean>;
export function findGmailThread(config: MailAccess, gmailId: string): Promise<{ messageId: string; references: string } | null>;
export function listImapMessages(config: MailAccess, options?: { sinceDays?: number; limit?: number; gmail?: boolean; maxFetch?: number; pick?: (entries: ImapEntry[]) => Promise<ImapEntry[]> }): Promise<Array<{
  id: string; messageId: string; references: string; from: string; fromAddress: string; subject: string; date: string | null; body: string; autoSubmitted: boolean;
}>>;
export function sendSmtpReply(config: MailAccess & { from: string; fromName?: string },
  message: { to: string; subject: string; inReplyTo?: string | null; references?: string; body: string; fresh?: boolean }): Promise<{ sent: true }>;
