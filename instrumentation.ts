export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { isAiProviderKeyringReady } = await import("@/lib/ai/provider-vault.mjs");
  if (!isAiProviderKeyringReady()) {
    console.warn("[config] AI credential encryption is unavailable. Set server-side AI_PROVIDER_ENCRYPTION_ACTIVE_KEY_ID and AI_PROVIDER_ENCRYPTION_KEYS before saving customer AI credentials.");
  }
}
