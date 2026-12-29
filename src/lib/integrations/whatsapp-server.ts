import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mustReach } from "@/lib/outage";
import { decryptOAuthTokens, encryptOAuthTokens, isValidEncryptionKey, type OAuthTokenBundle } from "@/lib/integrations/token-vault.mjs";

export type WhatsAppConfig = { phoneNumberId: string; wabaId: string; accessToken: string; displayPhoneNumber: string };
const context = (organizationId: string) => `${organizationId}:whatsapp`;
const vaultKey = () => process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
export const graphVersion = () => process.env.META_GRAPH_API_VERSION?.trim() || "v27.0";

/** Encrypts the WhatsApp access token with the server token-vault key. */
export function sealWhatsAppConfig(organizationId: string, config: WhatsAppConfig) {
  const key = vaultKey();
  if (!isValidEncryptionKey(key)) throw new Error("token_vault_missing");
  const bundle = { access_token: config.accessToken, token_type: "bearer", scope: "whatsapp_business_messaging", whatsapp: config } as unknown as OAuthTokenBundle;
  return encryptOAuthTokens(bundle, key, context(organizationId));
}

/** null: numer nie jest połączony. Gdy baza nie odpowiada, rzuca OutageError. */
export async function getWhatsAppConfig(service: SupabaseClient, organizationId: string, actorUserId: string): Promise<WhatsAppConfig | null> {
  const key = vaultKey();
  if (!isValidEncryptionKey(key)) return null;
  const { data: encrypted, error } = await service.rpc("get_inbox_provider_token_bundle", { target_organization_id: organizationId, actor_user_id: actorUserId, target_provider: "whatsapp" });
  mustReach({ error });
  if (error || typeof encrypted !== "string") return null;
  try { return (decryptOAuthTokens(encrypted, key, context(organizationId)) as unknown as { whatsapp: WhatsAppConfig }).whatsapp || null; }
  catch { return null; }
}
