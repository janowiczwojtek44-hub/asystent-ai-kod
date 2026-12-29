import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import AppShell from "@/app/app-shell";
import SetupHelp from "@/app/help/setup-help";
import InfoTip from "@/app/help/info-tip";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import { getWorkspaceContext } from "@/lib/supabase/workspace";
import { createClient } from "@/lib/supabase/server";
import { isValidEncryptionKey } from "@/lib/integrations/token-vault.mjs";
import { gmailAccessStage, googleReconnectDue, googleReconnectsWeekly, integrationTone } from "@/lib/integrations/gmail-access.mjs";
import { formatWarsaw } from "@/lib/warsaw-time.mjs";
import { timeAgo } from "@/lib/time-ago.mjs";
import MetaPageSelector from "@/app/integrations/meta-page-selector";
import AiProviderSettings from "@/app/settings/ai-provider-settings";
import ImapConnect from "@/app/integrations/imap-connect";
import WhatsAppConnect from "@/app/integrations/whatsapp-connect";
import InstagramStatus from "@/app/integrations/instagram-status";
import GmailSteps from "@/app/integrations/gmail-steps";
import { isGmailByPassword, MAIL_CHECK_MINUTES } from "@/lib/integrations/mailbox.mjs";
import MetaSteps from "@/app/integrations/meta-steps";
import { metaAccessStage } from "@/lib/integrations/meta-access.mjs";
import { canPublishToMetaPage } from "@/lib/integrations/meta-graph.mjs";
import { hasCustomerFeatureAccess, isSystemAdministrator } from "@/lib/admin/feature-access";
import { loadAllowance } from "@/lib/ai/allowance-server";
import { aiIncluded, aiWrites } from "@/lib/ai/allowance-view.mjs";
import { serverKey } from "@/lib/ai/server-key";
import IntegrationDetails from "@/app/integrations/integration-card";
import { PlatformGlyph } from "@/app/social/platform";
import { Panes, type Pane } from "@/app/ui/panes";
import { InstagramBusinessHowTo, WhatsAppHowTo } from "@/app/integrations/connection-guide";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { helpMailto } from "@/lib/support-contact";
import { GOOGLE_APP_NAME, META_APP_NAME } from "@/lib/brand.mjs";

export const metadata = { title: "Integracje" };

type IntegrationRow = { provider: string; provider_account_email: string; provider_account_name?: string; connection_status: string; selected_meta_page_id?: string | null; connected_at?: string | null; last_synced_at?: string | null };
type MetaPageRow = { page_id: string; page_name: string; page_tasks: string[]; instagram_account_id: string | null; instagram_username: string; is_available: boolean };

// Komunikaty po powrocie z logowania Google/Meta/Microsoft: co się stało i co kliknąć. Bez kodów.
const RETRY = "Kliknij „Połącz” jeszcze raz.";
const OUR_SIDE = "Coś poszło nie tak po naszej stronie. Spróbuj za kilka minut, a jeśli to się powtórzy — napisz do nas.";
const ALL_CONSENTS = "Nie wszystkie zgody zostały zaznaczone. Kliknij „Połącz” jeszcze raz i w oknie logowania zostaw zaznaczone wszystkie pola.";
const oauthErrors: Record<string, string> = {
  setup: OUR_SIDE, configuration: OUR_SIDE, storage: OUR_SIDE, schema: OUR_SIDE, connection: OUR_SIDE,
  meta_configuration: OUR_SIDE, meta_storage: OUR_SIDE, meta_schema: OUR_SIDE, meta_connection: OUR_SIDE,
  gmail_configuration: OUR_SIDE, gmail_storage: OUR_SIDE, gmail_schema: OUR_SIDE, gmail_connection: OUR_SIDE,
  outlook_configuration: OUR_SIDE, outlook_storage: OUR_SIDE, outlook_connection: OUR_SIDE,
  workspace: "Masz kilka firm. Wybierz jedną w menu konta i spróbuj ponownie.",
  meta_workspace: "W trakcie łączenia zmieniła się firma. Wybierz właściwą firmę i kliknij „Połącz” jeszcze raz.",
  gmail_workspace: "W trakcie łączenia zmieniła się firma. Wybierz właściwą firmę i kliknij „Połącz Gmail” jeszcze raz.",
  role: "Konta może łączyć tylko właściciel albo administrator firmy. Poproś go o połączenie.",
  outlook_workspace: "Konta może łączyć tylko właściciel albo administrator firmy. Poproś go o połączenie.",
  provider: "Google nie dał dostępu do kalendarza. Jeśli Twoje konto nie jest jeszcze zweryfikowane, zrób krok 1 przy Gmailu. W przeciwnym razie kliknij „Połącz” jeszcze raz.",
  gmail_denied: "Google zablokował połączenie. Najczęściej to znaczy, że konto nie jest jeszcze zweryfikowane — zrób krok 1 przy Gmailu i poczekaj na zielony status.",
  meta_denied: "Połączenie z Facebookiem zostało anulowane. " + RETRY,
  outlook_denied: "Połączenie z Outlookiem zostało anulowane. " + RETRY,
  state: "Łączenie trwało za długo. " + RETRY, session: "Zostałeś wylogowany. Zaloguj się i kliknij „Połącz” jeszcze raz.",
  exchange: "Google nie potwierdził logowania. " + RETRY, meta_state: "Łączenie trwało za długo. " + RETRY,
  meta_session: "Zostałeś wylogowany. Zaloguj się i kliknij „Połącz” jeszcze raz.", gmail_state: "Łączenie trwało za długo. " + RETRY,
  gmail_session: "Zostałeś wylogowany. Zaloguj się i kliknij „Połącz Gmail” jeszcze raz.", gmail_exchange: "Google nie potwierdził logowania. " + RETRY,
  outlook_state: "Łączenie trwało za długo. " + RETRY, outlook_session: "Zostałeś wylogowany. Zaloguj się i kliknij „Połącz” jeszcze raz.",
  outlook_exchange: "Microsoft nie potwierdził logowania. " + RETRY,
  scope: ALL_CONSENTS, gmail_scope: ALL_CONSENTS, outlook_scope: ALL_CONSENTS, meta_permissions: ALL_CONSENTS,
  account: "Nie udało się odczytać konta Google. " + RETRY, gmail_account: "Nie udało się odczytać konta Google. " + RETRY,
  outlook_account: "Nie udało się odczytać konta Microsoft. " + RETRY,
  gmail_refresh_token: "Google nie dał stałego dostępu. Kliknij „Połącz Gmail” jeszcze raz i zaznacz wszystkie zgody.",
  disconnect: "Nie udało się odłączyć kalendarza. Spróbuj jeszcze raz.", meta_disconnect: "Nie udało się odłączyć Facebooka. Spróbuj jeszcze raz.",
  gmail_disconnect: "Nie udało się odłączyć Gmaila. Spróbuj jeszcze raz.",
  public_mvp_unavailable: "Łączenie nowych kont jest chwilowo wyłączone. Napisz do nas, a włączymy je dla Ciebie.",
};

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await getWorkspaceContext();
  if (context.status === "ambiguous") return <OrganizationSelectionRequired />;
  if (context.status === "incomplete") return redirect("/onboarding");
  if (context.status !== "ready") return redirect("/");
  const supabase = await createClient();
  const params = await searchParams;
  const connectorsEnabled = arePublicConnectorsEnabled();
  const resultCode = typeof params.error === "string" ? params.error : "";
  const connectedMessage = params.connected === "google_calendar";
  const disconnectedMessage = params.disconnected === "google_calendar";
  const metaConnectedMessage = params.connected === "meta";
  const metaDisconnectedMessage = params.disconnected === "meta";
  const gmailConnectedMessage = params.connected === "google_gmail";
  const gmailDisconnectedMessage = params.disconnected === "google_gmail";
  const revocationPending = params.revocation === "pending";

  const googleConfigured = Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim()
    && process.env.GOOGLE_CLIENT_SECRET?.trim()
    && isValidEncryptionKey(process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "")
    && (process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
    && !/placeholder|your[_-]?key|example/i.test((process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) || "")
    && process.env.GOOGLE_REDIRECT_URI?.trim(),
  );
  const metaServiceKey = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const metaRedirect = process.env.META_REDIRECT_URI?.trim();
  const metaRedirectValid = (() => {
    try {
      const parsed = new URL(metaRedirect || "");
      return (parsed.protocol === "https:" || (parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname)))
        && parsed.pathname === "/api/integrations/meta/callback";
    } catch { return false; }
  })();
  const metaConfigured = Boolean(
    process.env.META_APP_ID?.trim() && process.env.META_APP_SECRET?.trim() && metaRedirectValid
    && isValidEncryptionKey(process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "")
    && metaServiceKey && !/placeholder|your[_-]?key|example/i.test(metaServiceKey),
  );
  const gmailRedirect = process.env.GOOGLE_GMAIL_REDIRECT_URI?.trim();
  const gmailRedirectValid = (() => {
    try {
      const parsed = new URL(gmailRedirect || "");
      return (parsed.protocol === "https:" || (parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname)))
        && parsed.pathname === "/api/integrations/gmail/callback";
    } catch { return false; }
  })();
  const gmailConfigured = Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()
    && gmailRedirectValid && isValidEncryptionKey(process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "")
    && (process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()));
  const outlookRedirect = process.env.MICROSOFT_OUTLOOK_REDIRECT_URI?.trim() || "";
  const outlookRedirectValid = (() => {
    try {
      const parsed = new URL(outlookRedirect);
      return (parsed.protocol === "https:" || (parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname)))
        && parsed.pathname === "/api/integrations/outlook/callback";
    } catch { return false; }
  })();
  const outlookConfigured = Boolean(process.env.MICROSOFT_CLIENT_ID?.trim() && process.env.MICROSOFT_CLIENT_SECRET?.trim()
    && outlookRedirectValid && isValidEncryptionKey(process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "")
    && (process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()));
  const userId = (await supabase!.auth.getUser()).data.user?.id || "";
  const { data: membership } = await supabase!.from("organization_members").select("role")
    .eq("user_id", userId)
    .eq("organization_id", context.organizationId).maybeSingle();
  const canManage = Boolean(membership && ["owner", "admin"].includes(membership.role));
  const { data: integrations, error: integrationsError } = await supabase!
    .from("organization_integrations")
    .select("provider,provider_account_email,provider_account_name,selected_meta_page_id,connection_status,connected_at,last_synced_at")
    .eq("organization_id", context.organizationId);
  const google = (integrations as IntegrationRow[] | null)?.find((row) => row.provider === "google_calendar");
  const meta = (integrations as IntegrationRow[] | null)?.find((row) => row.provider === "meta");
  const gmail = (integrations as IntegrationRow[] | null)?.find((row) => row.provider === "google_gmail");
  const outlook = (integrations as IntegrationRow[] | null)?.find((row) => row.provider === "microsoft_outlook");
  const imap = (integrations as IntegrationRow[] | null)?.find((row) => row.provider === "imap_mail");
  const whatsappRow = (integrations as IntegrationRow[] | null)?.find((row) => row.provider === "whatsapp");
  const whatsapp = whatsappRow?.connection_status === "connected" ? whatsappRow : undefined;
  const { data: whatsappNumber } = await supabase!.from("organization_whatsapp_numbers").select("display_phone_number,verified_name").eq("organization_id", context.organizationId).maybeSingle();
  const schemaReady = !integrationsError;
  const { error: metaSchemaError } = await supabase!.from("organization_meta_pages").select("page_id").eq("organization_id", context.organizationId).limit(1);
  const metaSchemaReady = !metaSchemaError;
  const googleReady = connectorsEnabled && schemaReady && googleConfigured && canManage;
  const metaReady = connectorsEnabled && schemaReady && metaSchemaReady && metaConfigured && canManage;
  const [{ data: gmailRequest }, { data: history }] = await Promise.all([
    supabase!.from("gmail_access_requests").select("gmail_address,status").eq("organization_id", context.organizationId).maybeSingle(),
    supabase!.from("organization_connection_history").select("provider").eq("organization_id", context.organizationId),
  ]);
  // „Rozłącz” usuwa połączenie, ale konto zostaje na liście w Google i w Meta, więc kroków nie trzeba powtarzać.
  const usedBefore = (...providers: string[]) => Boolean(history?.some(row => providers.includes(row.provider)));
  // Kalendarz i Gmail to ta sama aplikacja Google: konto, które kiedyś się połączyło, jest już zweryfikowane.
  const gmailStage = gmailAccessStage({
    openAccess: process.env.GMAIL_OPEN_ACCESS === "1" || Boolean(google),
    request: gmailRequest,
    integrationStatus: gmail?.connection_status || null,
    connectedBefore: usedBefore("google_gmail", "google_calendar"),
  });
  const googleVerified = Boolean(gmail || google) || gmailStage === "verified" || gmailStage === "returning";
  // Facebook w 4 krokach (jak Gmail). Administrator systemu jest administratorem aplikacji Meta, więc łączy od razu.
  const [{ data: metaRequest }, metaAppAdmin] = await Promise.all([
    supabase!.from("meta_access_requests").select("profile_url,status").eq("organization_id", context.organizationId).maybeSingle(),
    meta ? Promise.resolve(false) : isSystemAdministrator(userId).catch(() => false),
  ]);
  const metaStage = metaAccessStage({
    openAccess: process.env.META_OPEN_ACCESS === "1" || metaAppAdmin,
    request: metaRequest,
    integrationStatus: meta?.connection_status || null,
    connectedBefore: usedBefore("meta"),
  });
  const { data: metaPageRows } = meta?.connection_status === "connected"
    ? await supabase!.from("organization_meta_pages").select("page_id,page_name,page_tasks,instagram_account_id,instagram_username,is_available")
      .eq("organization_id", context.organizationId).order("page_name")
    : { data: [] as MetaPageRow[] };
  // Tylko strony z ostatniego połączenia — poprzednie są usuwane przy każdym łączeniu i przy „Rozłącz”.
  const pages = ((metaPageRows as MetaPageRow[] | null) || []).filter(page => page.is_available);
  const calendar = integrationTone(google?.connection_status);
  // Dopóki aplikacja Google jest w trybie testowym, Google co 7 dni wymaga ponownego połączenia.
  const weeklyGoogle = googleReconnectsWeekly(process.env);
  const reconnectInfo = (row?: IntegrationRow) => {
    const due = weeklyGoogle && row?.connection_status === "connected" ? googleReconnectDue(row.connected_at) : null;
    return due ? { overdue: due.getTime() <= Date.now(), when: formatWarsaw(due) } : null;
  };
  const gmailReconnect = reconnectInfo(gmail);
  // Co robi praca w tle: kiedy ostatnio sprawdziliśmy pocztę i kiedy przyszła ostatnia wiadomość z Facebooka.
  const [{ data: gmailAutomation }, { data: lastMetaCase }, allowance, readsMail] = await Promise.all([
    supabase!.from("organization_automation_settings").select("enabled,interval_minutes,last_run_at").eq("organization_id", context.organizationId).eq("automation_key", "gmail_monitor").maybeSingle(),
    supabase!.from("inbox_cases").select("created_at").eq("organization_id", context.organizationId)
      .in("channel", ["messenger", "instagram_dm", "facebook_comments", "instagram_comments"]).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    loadAllowance(context.organizationId),
    hasCustomerFeatureAccess(supabase!, userId, context.organizationId, "gmail"),
  ]);
  const every = (minutes: number) => minutes < 60 ? `co ${minutes} min` : `co ${minutes / 60} godz.`;
  const gmailActivity = gmail?.connection_status !== "connected" ? null
    : !gmailAutomation?.enabled ? "Automatyczne sprawdzanie wyłączone — nowe maile pobierzesz w Skrzynce przyciskiem „Sprawdź”."
    : `Ostatnie sprawdzenie: ${gmailAutomation.last_run_at ? timeAgo(gmailAutomation.last_run_at) : "jeszcze nie było"}. Sprawdzamy ${every(gmailAutomation.interval_minutes)}.`;
  const imapActivity = imap?.connection_status === "connected" ? `Ostatnie sprawdzenie: ${imap.last_synced_at ? timeAgo(imap.last_synced_at) : "jeszcze nie było"}. Sprawdzamy ${every(MAIL_CHECK_MINUTES)}.` : null;
  // Jedno miejsce na skrzynkę połączoną hasłem: albo Gmail na stałe, albo inna poczta.
  const gmailByPassword = isGmailByPassword(imap) ? imap : undefined;
  const otherMail = gmailByPassword ? undefined : imap;
  const metaActivity = meta?.connection_status === "connected" ? `Ostatnia wiadomość z Facebooka lub Instagrama: ${lastMetaCase?.created_at ? timeAgo(lastMetaCase.created_at) : "jeszcze żadnej"} (przychodzą od razu)` : null;
  const calendarReconnect = reconnectInfo(google);
  const calendarTone = calendarReconnect?.overdue ? { tone: "wait" as const, label: "Do odnowienia" } : calendar;
  const metaTone = integrationTone(meta?.connection_status);
  const showOutlook = Boolean(outlook || outlookConfigured);
  const outlookTone = integrationTone(outlook?.connection_status);
  const unavailable = <>Ta integracja jeszcze nie działa na Twoim koncie. <a href={helpMailto()}>Napisz do nas</a>, a włączymy ją.</>;
  const channels = [gmail?.connection_status === "connected" ? gmail : gmailByPassword || gmail, google, meta, whatsapp, otherMail, ...(showOutlook ? [outlook] : [])];
  const connectedCount = channels.filter(row => row?.connection_status === "connected").length;

  const paneTone = { ok: "ok", wait: "wait", error: "error", off: "idle" } as const;
  const state = (tone: keyof typeof paneTone, label: string) => ({ tone: paneTone[tone], label });
  const gmailState = gmailByPassword && gmail?.connection_status !== "connected" ? gmailByPassword.connection_status === "connected" ? state("ok", "Połączono na stałe") : state("error", "Wymaga nowego hasła")
    : gmailStage === "connected" ? gmailReconnect?.overdue ? state("wait", "Do odnowienia") : state("ok", "Połączono")
    : gmailStage === "expired" ? state("error", "Połącz ponownie") : gmailStage === "waiting" && !weeklyGoogle ? state("wait", "Czekamy na weryfikację") : state("off", "Niepołączono");
  const metaState = metaStage === "connected" ? state("ok", "Połączono") : metaStage === "expired" ? state("error", "Połącz ponownie")
    : metaStage === "ready" ? state("wait", "Przyjmij zaproszenie") : metaStage === "waiting" ? state("wait", "Dodajemy Cię do aplikacji") : state("off", "Niepołączono");
  const mailState = otherMail?.connection_status === "reauthorization_required" ? state("error", "Połącz ponownie") : otherMail ? state("ok", "Połączono") : state("off", "Niepołączono");
  const whatsappState = whatsapp && whatsappNumber ? state("ok", "Połączono") : whatsappRow ? state("error", "Połącz ponownie") : state("off", "Niepołączono");
  // Dopóki na serwerze nie ma klucza, niczego nie obiecujemy.
  const aiState = !allowance || (!serverKey() && !("own" in allowance && allowance.own)) ? undefined
    : !aiIncluded(allowance) ? state("off", allowance.source === "none" ? "Brak planu" : "Nie w planie") : aiWrites(allowance) ? state("ok", "Działa") : state("wait", allowance.source === "trial" && allowance.locked ? allowance.locked === "connect" ? "Podłącz konto" : "Nie pisze" : "Limit wykorzystany");

  // Komunikat po powrocie z logowania pokazujemy przy koncie, którego dotyczy, i od razu je otwieramy.
  const account = metaConnectedMessage || metaDisconnectedMessage || resultCode.startsWith("meta") ? "facebook"
    : gmailConnectedMessage || gmailDisconnectedMessage || resultCode.startsWith("gmail") ? "gmail"
    : resultCode.startsWith("outlook") && showOutlook ? "outlook"
    : connectedMessage || disconnectedMessage || (resultCode && !["public_mvp_unavailable", "role", "workspace"].includes(resultCode)) ? "kalendarz" : "";
  const good = (text: ReactNode) => <div className="form-message success" role="status">{text}</div>, bad = (text: ReactNode) => <div className="form-message error" role="alert">{text}</div>;
  const message = resultCode ? bad(oauthErrors[resultCode] || "Nie udało się połączyć. Kliknij „Połącz” jeszcze raz, a jeśli to się powtórzy — napisz do nas.")
    : params.unavailable === "feature" ? bad(<>Twój plan nie obejmuje tej integracji. <Link href="/plans">Zobacz plany</Link> albo napisz do nas.</>)
    : params.unavailable === "public-mvp" ? <div className="form-message" role="status">Nowe połączenia są chwilowo wyłączone. Napisz do nas, a włączymy je dla Twojego konta.</div>
    : (disconnectedMessage || metaDisconnectedMessage || gmailDisconnectedMessage) && revocationPending ? <div className="form-message" role="status">Odłączyliśmy konto. Dla pewności usuń też dostęp „{metaDisconnectedMessage ? META_APP_NAME : GOOGLE_APP_NAME}” w ustawieniach konta {metaDisconnectedMessage ? "Facebooka" : "Google"}.</div>
    : connectedMessage ? good(<>Kalendarz Google połączony. Wybierz kalendarz w zakładce <Link href="/calendar?zakladka=telefon">Kalendarz</Link>.</>)
    : disconnectedMessage ? good("Kalendarz Google odłączony.")
    : metaConnectedMessage && params.pages === "none" ? bad("Facebook połączony, ale nie udostępnił żadnej strony. W oknie Facebooka kliknij Edytuj ustawienia, wybierz portfolio firmowe i zaznacz stronę oraz konto Instagram. Potem kliknij „Połącz ponownie”.")
    : metaConnectedMessage && params.pages === "no_publish" ? bad("Facebook połączony, ale na żadnej z udostępnionych stron nie możesz publikować. Szczegóły są niżej.")
    : metaConnectedMessage && params.instagram === "permissions" ? bad("Facebook połączony, ale bez Instagrama. Niżej pokazujemy, co kliknąć.")
    : metaConnectedMessage && params.instagram === "not_linked" ? bad("Facebook połączony, ale strona nie ma podpiętego Instagrama. Niżej pokazujemy, co kliknąć.")
    : metaConnectedMessage ? good("Facebook i Instagram połączone. Wybierz stronę niżej.")
    : metaDisconnectedMessage ? good("Facebook i Instagram odłączone.")
    : gmailConnectedMessage ? good("Gmail połączony. Wiadomości pojawią się w Skrzynce.")
    : gmailDisconnectedMessage ? good("Gmail odłączony.") : null;
  const about = (id: string) => message && account === id ? message : null;

  // Zanim ktoś połączy pocztę, mówimy, co się z nią od razu stanie.
  const firstLook = readsMail ? <div className="int-note">Po połączeniu przejrzymy maile z ostatnich 30 dni razem z folderem Wysłane i pokażemy, kto dalej czeka na odpowiedź. Nic nie wyślemy.</div> : null;
  const panes: Pane[] = [
    { id: "gmail", icon: "sms", color: "#e2483a", title: "Gmail", hint: "Maile od klientów i gotowe odpowiedzi", state: gmailState, group: "Najważniejsze", content: <>{about("gmail")}{gmailStage !== "connected" && !gmailByPassword && firstLook}
      <GmailSteps stage={gmailStage} requestedAddress={gmailRequest?.gmail_address || null} connectedEmail={gmail?.provider_account_email || null}
        canManage={canManage} available={connectorsEnabled && gmailConfigured && schemaReady}
        weeklyReconnect={weeklyGoogle} reconnect={gmailReconnect} activity={gmailActivity}
        byPassword={gmailByPassword ? { email: gmailByPassword.provider_account_email, expired: gmailByPassword.connection_status !== "connected", activity: imapActivity } : null}
        replaces={otherMail ? [otherMail.provider_account_name, otherMail.provider_account_email].filter(Boolean).join(", ") : null} /></> },
    { id: "facebook", icon: "share", glyph: <PlatformGlyph id="facebook" size={30} />, color: "#0866ff", title: "Facebook i Instagram", hint: "Messenger, komentarze i posty", state: metaState, group: "Najważniejsze", content: <>{about("facebook")}
      {metaStage !== "connected" && metaStage !== "expired" ? <MetaSteps stage={metaStage} requestedProfile={metaRequest?.profile_url || null} requestStatus={metaRequest?.status || null}
        canManage={canManage} available={connectorsEnabled && schemaReady && metaSchemaReady && metaConfigured} />
      : <IntegrationDetails purpose="Wiadomości z Messengera i Instagrama trafiają do Skrzynki, a posty publikujesz z zakładki Social."
        account={meta?.provider_account_name} activity={metaActivity}
        problem={metaTone.tone === "error" ? "Facebook unieważnił dostęp (wygasło logowanie, zmieniono hasło albo odebrano uprawnienia). Kliknij „Połącz ponownie” i zaloguj się jeszcze raz." : undefined}
        actions={canManage ? <>
          {metaReady ? <a className={meta?.connection_status === "connected" ? "secondary-button" : "primary-button"} href="/api/integrations/meta/start">Połącz ponownie</a>
            : <button type="button" className="primary-button" disabled>Połącz ponownie</button>}
          <form method="post" action="/api/integrations/meta/disconnect"><button className="text-button int-quiet" type="submit">Rozłącz</button></form>
        </> : undefined}
        howTo={<InstagramBusinessHowTo />}
        about={<><p>Po połączeniu nie musisz zaglądać do Messengera i Instagrama — wiadomości od klientów są w jednym miejscu, w Skrzynce. Posty na Facebooka i Instagrama publikujesz z zakładki Social.</p><p>Przykład: ktoś pyta pod postem o cenę. Asystent przygotowuje odpowiedź, a Ty klikasz „Wyślij”.</p></>}>
        {meta?.connection_status === "connected" && <><MetaPageSelector
          pages={pages.map(page => ({
            id: page.page_id, name: page.page_name, tasks: page.page_tasks,
            instagramAccountId: page.instagram_account_id, instagramUsername: page.instagram_username,
            canPublish: canPublishToMetaPage(page.page_tasks),
          }))}
          selectedPageId={meta.selected_meta_page_id || null}
          canReconnect={canManage}
        />
        {canManage && <InstagramStatus linkedUsername={pages.find(page => page.instagram_account_id && page.instagram_username)?.instagram_username || null} />}</>}
      </IntegrationDetails>}</> },
    ...(canManage ? [{ id: "model-ai", icon: "magicpen", color: "#7a5cf0", title: "Asystent AI", hint: "Pisze odpowiedzi i posty. Tu sprawdzisz limit", state: aiState, group: "Najważniejsze",
      content: <AiProviderSettings allowance={allowance} /> } satisfies Pane] : []),

    // Pozostałe konta: tylko dla tych, którzy z nich korzystają.
    { id: "inna-poczta", icon: "message-text", color: "#64748b", title: "Inna poczta", hint: "WP, Onet, Interia, o2 albo własna domena", state: mailState, group: "Pozostałe konta", content: <>{!otherMail && firstLook}
      <ImapConnect connected={Boolean(otherMail)} email={otherMail?.provider_account_email} needsReauth={otherMail?.connection_status === "reauthorization_required"} canManage={canManage} activity={otherMail ? imapActivity : null}
        replaces={gmailByPassword ? `Gmail (${gmailByPassword.provider_account_email})` : null} /></> },
    ...(showOutlook ? [{ id: "outlook", icon: "sms", color: "#0f6cbd", title: "Outlook i Microsoft 365", hint: "Firmowa poczta Microsoft", state: state(outlookTone.tone, outlookTone.label), group: "Pozostałe konta", content: <>{about("outlook")}{outlook?.connection_status !== "connected" && firstLook}
      <IntegrationDetails purpose="Maile z Outlooka trafiają do Skrzynki, a odpowiedzi wychodzą z Twojego adresu."
        account={outlook?.provider_account_email}
        problem={outlookTone.tone === "error" ? "Połączenie z Outlookiem wygasło. Kliknij „Połącz ponownie”." : undefined}
        actions={canManage && connectorsEnabled && outlookConfigured ? <a className={outlook?.connection_status === "connected" ? "secondary-button" : "primary-button"} href="/api/integrations/outlook/start">{outlook ? "Połącz ponownie" : "Połącz Outlook"}</a> : undefined}
        about={<p>Jeśli firmową pocztę masz w Outlooku albo Microsoft 365, połącz ją tutaj. Działa tak samo jak Gmail.</p>} /></> } satisfies Pane] : []),
    { id: "whatsapp", icon: "whatsapp", color: "#1f9d50", title: "WhatsApp", hint: "Tylko WhatsApp Business", state: whatsappState, group: "Pozostałe konta", content:
      <WhatsAppConnect connected={Boolean(whatsapp && whatsappNumber)} expired={Boolean(whatsappRow && whatsappRow.connection_status !== "connected")}
        number={whatsappNumber ? [whatsappNumber.verified_name, whatsappNumber.display_phone_number].filter(Boolean).join(", ") : undefined}
        canManage={canManage && connectorsEnabled} howTo={<WhatsAppHowTo />} /> },
    { id: "kalendarz", icon: "calendar-1", color: "#3b78e7", title: "Kalendarz Google", hint: "Zajęte godziny z Twojego Google", state: state(calendarTone.tone, calendarTone.label), group: "Pozostałe konta", content: <>{about("kalendarz")}
      <IntegrationDetails purpose="Godziny zajęte w Kalendarzu Google przestają być proponowane klientom."
        account={google?.provider_account_email}
        problem={calendar.tone === "error" ? `Połączenie z kalendarzem wygasło.${weeklyGoogle ? " To normalne — Google wymaga tego co 7 dni." : ""} Kliknij „Połącz ponownie” i wybierz to samo konto Google.`
          : undefined}
        warning={calendarReconnect?.overdue ? "Minęło 7 dni od połączenia, więc Google mógł je już wyłączyć. Kliknij „Połącz ponownie” i wybierz to samo konto Google." : undefined}
        note={calendarReconnect && !calendarReconnect.overdue ? `Google co 7 dni wymaga ponownego połączenia — następny raz ${calendarReconnect.when}. Wtedy kliknij „Połącz ponownie” i wybierz to samo konto.` : !google ? (!googleReady && canManage ? unavailable : !googleVerified ? <>Google wpuszcza na razie tylko konta z naszej listy. Wyślij nam swój adres <a href="#gmail">przy Gmailu</a>, w części „Wolę logowanie przez Google”. Potem ten przycisk się włączy.</> : "Nie masz Kalendarza Google? Nie musisz go zakładać. Wizyty, wolne godziny i rezerwacje masz w zakładce Kalendarz.") : undefined}
        actions={canManage ? <>
          {google?.connection_status === "connected" && calendarReconnect?.overdue && googleReady && <a className="primary-button" href="/api/integrations/google/start">Połącz ponownie</a>}
          {google?.connection_status === "connected" ? <Link className="secondary-button" href="/calendar?zakladka=telefon">Wybierz kalendarz</Link>
            : googleReady && googleVerified ? <a className="primary-button" href="/api/integrations/google/start">{google ? "Połącz ponownie" : "Połącz Kalendarz"}</a>
            : <button type="button" className="primary-button" disabled>Połącz Kalendarz</button>}
          {google && <form method="post" action="/api/integrations/google/disconnect"><button className="text-button int-quiet" type="submit">Rozłącz</button></form>}
        </> : undefined}
        about={<><p>Wizyty i rezerwacje prowadzisz w zakładce Kalendarz w tej aplikacji. Kalendarz Google przydaje się, gdy zapisujesz w nim też inne sprawy.</p><p>Przykład: w czwartek o 16:00 masz w Google zebranie w szkole. Klient, który chce się umówić, nie zobaczy tej godziny jako wolnej.</p><p>Chcesz widzieć wizyty z aplikacji w telefonie? Link jest w <Link href="/calendar?zakladka=telefon">Kalendarz, „Telefon i Google”</Link>.</p></>} /></> },
  ];

  return <AppShell {...context} activePath="/integrations">
    <div className="content module-page"><h1 className="sr-only">Integracje</h1><div className="ws int-page">
      <div className="ws-bar">
        <p className="ws-lead">Połącz konta w 3 kliknięciach. Wszystko jest opcjonalne oprócz jednej skrzynki, na którą piszą do Ciebie klienci — e-mail albo Messenger.</p>
        <span className="int-progress">Połączone: {connectedCount} z {channels.length}<InfoTip label="Ile kont muszę połączyć?" text="Wystarczy jedno: skrzynka, na którą piszą do Ciebie klienci (e-mail albo Facebook). Resztę łączysz tylko, jeśli chcesz." /></span>
      </div>
      {message && !account && message}
      <Panes panes={panes} start={account} foot={<SetupHelp compact />} aside={<section className="ws-card int-safe" id="int-security">
        <div className="ws-part"><h2>Twoje dane są bezpieczne i zaszyfrowane</h2><ul>
          <li>Do Google, Facebooka i Microsoftu logujesz się na ich stronach. Zwykłego hasła do tych kont nigdy nam nie podajesz.</li>
          <li>Dostęp do kont, a przy poczcie jej hasło (w Gmailu: hasło aplikacji), przechowujemy zaszyfrowane na serwerze. Nie trafiają do przeglądarki ani do logów.</li>
          <li>Asystent niczego nie wysyła bez Twojej zgody, dopóki nie włączysz automatycznych odpowiedzi.</li>
          <li>Każde konto odłączysz jednym kliknięciem. Wtedy usuwamy dostęp do niego z naszego serwera.</li>
        </ul></div>
        <div className="ws-card-foot"><SetupHelp compact /></div>
      </section>} />
    </div></div>
  </AppShell>;
}
