export class MailProtocolError extends Error { constructor(code: string, message: string, outcome?: "permanent" | "unknown" | "retryable"); code: string; outcome: "permanent" | "unknown" | "retryable"; status: number; }
export type MailPreset = { label: string; imapHost: string; imapPort: number; smtpHost: string; smtpPort: number };
export const MAIL_PRESETS: Readonly<Record<"gmail" | "yahoo" | "wp" | "onet" | "interia" | "o2" | "icloud" | "zoho" | "gmx" | "custom", MailPreset>>;
export function validateMailHost(host: string, port: number): boolean;
export function requirePublicMailHost(host: string, reachOf?: (host: string) => Promise<"public" | "private" | "missing" | "unknown">): Promise<void>;
/** `connect` podmienia połączenie w testach. */
type MailAccess = { host: string; port?: number; user: string; password: string; timeoutMs?: number; connect?: (host: string, port: number, timeoutMs: number) => Promise<unknown> };
export type ImapEntry = { uid: number; id: string; gmailId: string };
export function verifyImapLogin(config: MailAccess): Promise<boolean>;
export function verifySmtpLogin(config: MailAccess): Promise<boolean>;
export function findGmailThread(config: MailAccess, gmailId: string): Promise<{ messageId: string; references: string } | null>;
/** `machine`: newsletter albo mail automatyczny. `answered`: program pocztowy oznaczył go jako odpowiedziany. */
export type InboxHeader = { uid: number; id: string; gmailId: string; thread: string; at: string | null; from: string; messageId: string; machine: boolean; answered: boolean };
/** Mail wysłany z tej skrzynki przez człowieka: do kogo, kiedy i na co odpowiada. */
export type SentMail = { at: string | null; thread: string; to: string[]; references: string[] };
export type ImapMessage = { id: string; messageId: string; references: string; from: string; fromAddress: string; subject: string; date: string | null; body: string; autoSubmitted: boolean };
type ReadOptions = { sinceDays?: number; limit?: number; gmail?: boolean; maxFetch?: number; pick?: (entries: ImapEntry[]) => Promise<ImapEntry[]>; /** Nadawcy, których maile mogą poczekać. */ last?: (from: string) => boolean };
export function readImapMailbox(config: MailAccess, options?: ReadOptions & { sentDays?: number }): Promise<{ messages: ImapMessage[]; sent: SentMail[] | null }>;
export function listImapMessages(config: MailAccess, options?: ReadOptions): Promise<ImapMessage[]>;
export function scanImapMailbox(config: MailAccess, options?: { sinceDays?: number; limit?: number; gmail?: boolean }): Promise<{ inbox: InboxHeader[]; sent: SentMail[] | null; since: string | null }>;
export function fetchImapMessages(config: MailAccess, ids: string[], options?: { gmail?: boolean }): Promise<ImapMessage[]>;
export function findSentTo(config: MailAccess, address: string, options?: { sinceDays?: number; gmail?: boolean }): Promise<SentMail[] | null>;
export function folderName(raw: string): string;
export function sendSmtpReply(config: MailAccess & { from: string; fromName?: string },
  message: { to: string; subject: string; inReplyTo?: string | null; references?: string; body: string; fresh?: boolean; /** Wysłane bez człowieka: odpowiedź automatu albo powiadomienie. */ auto?: "" | "reply" | "notice" }): Promise<{ sent: true }>;
