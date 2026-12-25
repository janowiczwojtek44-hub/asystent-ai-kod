export type OAuthTokenBundle = {
  access_token: string;
  refresh_token?: string;
  token_type: string;
  scope: string;
  account_id?: string;
  pages?: Array<{
    id: string;
    name: string;
    accessToken: string;
    tasks: string[];
    instagramAccount: { id: string; username: string } | null;
  }>;
  account_email?: string;
};
export function isValidEncryptionKey(encodedKey: string): boolean;
export function encryptOAuthTokens(tokens: OAuthTokenBundle, encodedKey: string, context: string): string;
export function decryptOAuthTokens(value: string, encodedKey: string, context: string): OAuthTokenBundle;
