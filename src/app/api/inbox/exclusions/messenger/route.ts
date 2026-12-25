import { NextResponse } from "next/server";
import { getInboxActor } from "@/lib/inbox/actor";
import { createServiceClient } from "@/lib/supabase/service";
import { decryptOAuthTokens } from "@/lib/integrations/token-vault.mjs";
import { listMetaMessengerContacts, MetaGraphError, type MetaMessengerContact } from "@/lib/integrations/meta-graph.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Ostatnie rozmowy z Messengera na stronach firmy — do wybrania jako prywatne (wyjątki). Tylko właściciel lub administrator. */
export async function GET() {
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const { client: db, organizationId, userId } = context.actor;
  const service = createServiceClient();
  const key = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  if (!service || !key) return NextResponse.json({ error: "Serwer nie jest gotowy do odczytu rozmów z Messengera." }, { status: 503 });
  const { data: encrypted } = await service.rpc("get_meta_token_bundle", { target_organization_id: organizationId, actor_user_id: userId });
  if (typeof encrypted !== "string") return NextResponse.json({ error: "Facebook nie jest połączony. Połącz go w Integracjach." }, { status: 409 });
  let tokens;
  try { tokens = decryptOAuthTokens(encrypted, key, `${organizationId}:meta`); }
  catch { return NextResponse.json({ error: "Połącz Facebooka ponownie w Integracjach." }, { status: 409 }); }
  if (!String(tokens.scope || "").split(/\s+/).includes("pages_messaging")) {
    return NextResponse.json({ error: "Połącz Facebooka ponownie i zezwól na dostęp do wiadomości strony." }, { status: 403 });
  }
  const version = process.env.META_GRAPH_API_VERSION?.trim() || "v27.0";
  const contacts: Array<MetaMessengerContact & { page: string }> = [];
  for (const page of (tokens.pages || []).slice(0, 5)) {
    if (!page?.accessToken) continue;
    try {
      for (const contact of await listMetaMessengerContacts({ pageId: page.id, pageAccessToken: page.accessToken }, { version })) contacts.push({ ...contact, page: page.name });
    } catch (error) {
      const code = error instanceof MetaGraphError ? error.code : "unknown";
      console.error("Messenger contacts load failed", { code });
      if (code === "reauthorization_required") return NextResponse.json({ error: "Połączenie z Facebookiem wygasło. Połącz go ponownie w Integracjach." }, { status: 409 });
      if (code === "permission_denied") return NextResponse.json({ error: "Facebook nie pozwolił odczytać rozmów strony. Połącz go ponownie i zezwól na wiadomości." }, { status: 403 });
    }
  }
  const { data: rules } = await db.from("inbox_exclusions").select("value").eq("organization_id", organizationId).eq("kind", "messenger").limit(1000);
  const excluded = new Set((rules || []).map(rule => rule.value));
  contacts.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  return NextResponse.json({ contacts: contacts.map(contact => ({ ...contact, excluded: excluded.has(contact.id) })) }, { headers: { "Cache-Control": "no-store" } });
}
