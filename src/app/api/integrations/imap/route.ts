import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getInboxActor, type InboxActor } from "@/lib/inbox/actor";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { MAIL_PRESETS, MailProtocolError, validateMailHost, verifyImapLogin, verifySmtpLogin } from "@/lib/integrations/mail-protocols.mjs";
import { sealImapConfig } from "@/lib/integrations/imap-server";
import { disconnectGoogleGmail } from "@/lib/integrations/gmail-server";
import { mailPassword } from "@/lib/integrations/mailbox.mjs";
import { reviewNewMailbox } from "@/lib/inbox/review-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  preset: z.enum(["gmail", "yahoo", "wp", "onet", "interia", "o2", "icloud", "zoho", "gmx", "custom"]),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(256),
  imapHost: z.string().trim().max(253).optional(), imapPort: z.number().int().optional(),
  smtpHost: z.string().trim().max(253).optional(), smtpPort: z.number().int().optional(),
});

/**
 * Gmail na stałe zastępuje połączenie przez Google: dwa naraz dublowałyby maile.
 * Tryb AI, ton i języki ustawione dla Gmaila przechodzą na nowe połączenie, żeby asystent nie zamilkł.
 */
async function replaceGoogleConnection(service: SupabaseClient, { client, organizationId, userId }: InboxActor) {
  const { data: modes } = await client.from("inbox_channel_settings").select("channel,mode,tone,languages,forbidden_topics").eq("organization_id", organizationId).in("channel", ["gmail", "imap_email"]);
  const before = modes?.find(row => row.channel === "gmail");
  if (before && !modes?.some(row => row.channel === "imap_email")) {
    const { error } = await client.from("inbox_channel_settings").insert({ ...before, channel: "imap_email", organization_id: organizationId, updated_by: userId, updated_at: new Date().toISOString() });
    if (error) console.error("Gmail mode could not be carried over", { code: error.code });
  }
  const { data: previous } = await service.from("organization_integrations").select("provider").eq("organization_id", organizationId).eq("provider", "google_gmail").maybeSingle();
  if (previous) await disconnectGoogleGmail(service, organizationId, userId);
}

/** Connects an IMAP/SMTP mailbox after verifying the login with the mail server. */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Podaj adres e-mail, hasło i dostawcę poczty." }, { status: 400 });
  const preset = MAIL_PRESETS[parsed.data.preset];
  const gmail = parsed.data.preset === "gmail";
  const password = mailPassword(parsed.data.preset, parsed.data.password);
  if (!password) return NextResponse.json({ error: "Hasło aplikacji Google ma 16 liter. Utwórz je na stronie Google i wklej tutaj. Zwykłe hasło do konta nie zadziała." }, { status: 400 });
  const config = {
    preset: parsed.data.preset, email: parsed.data.email, password,
    imapHost: (parsed.data.preset === "custom" ? parsed.data.imapHost : preset.imapHost) || "",
    imapPort: (parsed.data.preset === "custom" ? parsed.data.imapPort : preset.imapPort) || 993,
    smtpHost: (parsed.data.preset === "custom" ? parsed.data.smtpHost : preset.smtpHost) || "",
    smtpPort: (parsed.data.preset === "custom" ? parsed.data.smtpPort : preset.smtpPort) || 465,
  };
  if (!validateMailHost(config.imapHost, config.imapPort) || !validateMailHost(config.smtpHost, config.smtpPort)) {
    return NextResponse.json({ error: "Sprawdź adresy serwerów. IMAP używa portu 993, SMTP portu 465 lub 587." }, { status: 400 });
  }
  try { await verifyImapLogin({ host: config.imapHost, port: config.imapPort, user: config.email, password: config.password }); }
  catch (error) {
    const code = error instanceof MailProtocolError ? error.code : "";
    if (code === "web_login_required") return NextResponse.json({ error: "Google prosi o potwierdzenie logowania. Otwórz Gmaila w przeglądarce, potwierdź, że to Ty, i spróbuj jeszcze raz." }, { status: 401 });
    if (code === "auth_failed") return NextResponse.json({ error: gmail ? "Google odrzucił adres albo hasło. Sprawdź, czy hasło aplikacji powstało na tym samym koncie Google, i wklej je jeszcze raz."
      : "Serwer odrzucił adres lub hasło. Większość dostawców wymaga hasła aplikacji (nie zwykłego hasła) i włączonego IMAP w ustawieniach poczty." }, { status: 401 });
    return NextResponse.json({ error: error instanceof MailProtocolError ? error.message : "Nie udało się połączyć z serwerem poczty." }, { status: 502 });
  }
  // Odbieranie działa. Wysyłanie sprawdzamy osobno, żeby odpowiedzi i przypomnienia nie przepadały po cichu.
  try { await verifySmtpLogin({ host: config.smtpHost, port: config.smtpPort, user: config.email, password: config.password }); }
  catch (error) {
    const auth = error instanceof MailProtocolError && error.code === "auth_failed";
    return NextResponse.json({ error: auth ? "Odbieranie działa, ale serwer nie pozwala wysyłać. Włącz SMTP (wysyłanie przez programy pocztowe) w ustawieniach poczty i spróbuj jeszcze raz."
      : "Odbieranie działa, ale nie udało się połączyć z serwerem wychodzącym. Sprawdź jego adres i port." }, { status: auth ? 401 : 502 });
  }
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Usługa integracji jest niedostępna." }, { status: 503 });
  let sealed: string;
  try { sealed = sealImapConfig(context.actor.organizationId, config); }
  catch { return NextResponse.json({ error: "Serwer nie ma skonfigurowanego sejfu tokenów (OAUTH_TOKEN_ENCRYPTION_KEY)." }, { status: 503 }); }
  const { error } = await service.rpc("store_inbox_provider_connection", {
    target_organization_id: context.actor.organizationId, actor_user_id: context.actor.userId, target_provider: "imap_mail",
    account_name: preset.label, account_email: config.email, encrypted_token_bundle: sealed, token_expires_at: null,
  });
  if (error) return NextResponse.json({ error: error.code === "22023" ? "Baza nie zna jeszcze tej integracji — zastosuj migrację 0066." : "Nie udało się zapisać połączenia." }, { status: 503 });
  if (gmail) await replaceGoogleConnection(service, context.actor);
  const { client, organizationId, userId } = context.actor;
  // review: strona przechodzi od razu do ekranu „kto dalej czeka na odpowiedź”.
  return NextResponse.json({ connected: true, email: config.email, review: await reviewNewMailbox(service, client, organizationId, userId, "imap_email") });
}

export async function DELETE(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Usługa integracji jest niedostępna." }, { status: 503 });
  const { error } = await service.rpc("disconnect_imap_mailbox", { target_organization_id: context.actor.organizationId, actor_user_id: context.actor.userId });
  if (error) return NextResponse.json({ error: "Nie udało się odłączyć skrzynki." }, { status: 503 });
  return NextResponse.json({ disconnected: true });
}
