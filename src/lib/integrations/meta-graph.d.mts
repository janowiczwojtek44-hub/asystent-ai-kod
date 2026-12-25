export class MetaGraphError extends Error {
  constructor(code: string, message: string, options?: { status?: number; outcome?: "permanent" | "retryable" | "unknown"; providerCode?: number | null });
  code: string;
  status: number;
  outcome: "permanent" | "retryable" | "unknown";
  providerCode: number | null;
}

export function exchangeMetaAuthorizationCode(input: { code: string; appId: string; appSecret: string; redirectUri: string }, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<{ accessToken: string; tokenType: string; expiresIn: number }>;
export function getMetaIdentity(accessToken: string, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<{ id: string; name: string }>;
export function getMetaGrantedPermissions(accessToken: string, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<string[]>;
export function revokeMetaPermissions(accessToken: string, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<boolean>;

export type MetaPage = {
  id: string;
  name: string;
  accessToken: string;
  tasks: string[];
  instagramAccount: { id: string; username: string } | null;
};

export function listMetaPages(userAccessToken: string, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<MetaPage[]>;
export function discoverMetaPages(userAccessToken: string, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<{ pages: MetaPage[]; source: "accounts" | "business"; businessCount: number; businessError: string }>;
export function canPublishToMetaPage(tasks: unknown): boolean;
export function getMetaPermissionStatuses(accessToken: string, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<{ permission: string; status: string }[]>;
export function getMetaGranularScopes(userAccessToken: string, app: { appId: string; appSecret: string }, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<{ isValid: boolean; type: string; expiresAt: number | null; granularScopes: { scope: string; targetIds: string[] }[] }>;
export function metaPagePublicMetadata(page: MetaPage): Omit<MetaPage, "accessToken">;
export function publishMetaPageText(input: { pageId: string; pageAccessToken: string; message: string }, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<{ id: string }>;
export function publishMetaPagePhoto(input: { pageId: string; pageAccessToken: string; imageUrl: string; caption: string }, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<{ id: string }>;
export function publishInstagramPhoto(input: { instagramAccountId: string; pageAccessToken: string; imageUrl: string; caption: string }, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<{ id: string }>;
export function sendMetaPrivateText(input: { pageId: string; recipientId: string; pageAccessToken: string; message: string }, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<{ messageId: string; recipientId: string }>;
export function replyMetaComment(input: { commentId: string; pageAccessToken: string; message: string }, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<{ id: string }>;

export function subscribeMetaPageWebhooks(input: { pageId: string; pageAccessToken: string; fields?: string[] }, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<boolean>;
export function getWhatsAppPhoneNumber(input: { phoneNumberId: string; accessToken: string }, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<{ displayPhoneNumber: string; verifiedName: string }>;
export function subscribeWhatsAppWebhooks(input: { wabaId: string; accessToken: string }, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<{ success: boolean }>;
export function sendWhatsAppText(input: { phoneNumberId: string; accessToken: string; to: string; message: string }, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<{ messageId: string }>;
export type WhatsAppIncoming = { phoneNumberId: string; messageId: string; from: string; sender: string; body: string; timestamp?: number };
export function normalizeWhatsAppWebhook(payload: unknown): WhatsAppIncoming[];
export type MetaMessengerContact = { id: string; name: string; updatedAt: string | null };
export function listMetaMessengerContacts(input: { pageId: string; pageAccessToken: string; limit?: number }, options?: { fetchImpl?: typeof fetch; version?: string }): Promise<MetaMessengerContact[]>;
